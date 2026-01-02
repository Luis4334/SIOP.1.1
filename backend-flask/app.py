import time
import json
import os
import mysql.connector
from threading import Thread, Event

from flask import Flask, render_template, jsonify, request, send_file
from flask_socketio import SocketIO, emit
from werkzeug.security import generate_password_hash, check_password_hash
import pandas as pd
from io import BytesIO

# PID control
try:
    import numpy as np  # opcional para cálculos auxiliares
except Exception:
    np = None
try:
    from simple_pid import PID
except Exception:
    PID = None

# --- Configuración ---
# Debe coincidir con la configuración de tu script comunicacion-modbus-fast.py
DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "", # ¡Recuerda poner tu contraseña si no es vacía!
    "database": "siop"
}

# --- PID: almacenamiento de controladores activos en memoria ---
# Estructura: { control_id: { 'pid': PID, 'pv_tag': str, 'ao_tag': str|None, 'sample_time': float } }
PID_CONTROLLERS = {}

# --- Control de modo global (AUTOMATIC | MANUAL) ---
CONTROL_MODE = 'AUTOMATIC'

# Último valor manual aplicado (0-100) para referencia rápida
LAST_MANUAL_OUTPUT = 0.0

# --- Persistencia del Estado del Servidor ---
STATE_FILE = 'server_state.json'

def load_server_state():
    global CONTROL_MODE
    try:
        print(f"[DEBUG] Buscando archivo: {STATE_FILE}")
        print(f"[DEBUG] Ruta absoluta: {os.path.abspath(STATE_FILE)}")
        if os.path.exists(STATE_FILE):
            print(f"[DEBUG] Archivo encontrado, leyendo...")
            with open(STATE_FILE, 'r') as f:
                content = f.read()
                print(f"[DEBUG] Contenido del archivo: {content}")
                state = json.loads(content)
                print(f"[DEBUG] Estado parseado: {state}")
                mode = state.get('CONTROL_MODE', 'AUTOMATIC')
                print(f"[DEBUG] Modo extraído: {mode}")
                CONTROL_MODE = mode
                print(f"✅ Estado cargado: CONTROL_MODE={CONTROL_MODE}")
        else:
            print(f"[DEBUG] Archivo no existe, usando AUTOMATIC por defecto")
    except Exception as e:
        print(f"❌ Error cargando estado: {e}")

def save_server_state():
    try:
        with open(STATE_FILE, 'w') as f:
            json.dump({'CONTROL_MODE': CONTROL_MODE}, f)
    except Exception as e:
        print(f"Error guardando estado: {e}")

# Cargar estado al inicio
load_server_state()

# --- Utilidades de configuración ---
def get_config_value(tag_variable: str):
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute("SELECT valor_actual FROM configuracion_actual WHERE tag_variable=%s LIMIT 1", (tag_variable,))
        row = cursor.fetchone()
        cursor.close()
        conexion.close()
        return row[0] if row else None
    except Exception as e:
        print(f"get_config_value error for {tag_variable}: {e}")
        return None

def get_config_float(tag_variable: str, default: float=None):
    try:
        v = get_config_value(tag_variable)
        return float(v) if v is not None else default
    except Exception:
        return default

def ensure_pid_loaded(control_id: str='default'):
    if control_id in PID_CONTROLLERS:
        return True
    if PID is None:
        return False
    # Cargar parámetros desde configuracion_actual (case-insensitive)
    def cfg_any(keys, default=None, as_float=False):
        for k in keys:
            v = get_config_value(k)
            if v is not None:
                if as_float:
                    try:
                        return float(v)
                    except Exception:
                        continue
                return v
        return default

    kp = cfg_any(['Kp','kp'], 1.0, as_float=True)
    ki = cfg_any(['Ki','ki'], 0.0, as_float=True)
    kd = cfg_any(['Kd','kd'], 0.0, as_float=True)
    sp = cfg_any(['SP','sp'], 0.0, as_float=True)
    st = cfg_any(['Ts','ts'], 1.0, as_float=True) or 1.0
    # PV/AO tags: si la BD no guarda texto, usar defaults válidos
    pv_db = cfg_any(['PV_TAG','pv_tag'], None, as_float=False)
    ao_db = cfg_any(['AO_TAG','ao_tag'], None, as_float=False)
    pv_tag = pv_db if isinstance(pv_db, str) and pv_db.strip() else 'Presion_Casing'
    ao_tag = ao_db if isinstance(ao_db, str) and ao_db.strip() else 'AO-01'
    try:
        pid = PID(kp, ki, kd, setpoint=sp, sample_time=float(st))
        pid.output_limits = (0, 100)
        PID_CONTROLLERS[control_id] = { 'pid': pid, 'pv_tag': str(pv_tag), 'ao_tag': str(ao_tag), 'sample_time': float(st) }
        return True
    except Exception as e:
        print(f"ensure_pid_loaded init error: {e}")
        return False

# --- Helper: guardar/actualizar valor en configuracion_actual ---
# Convención usada para parámetros PID: '<PV>:SP', '<PV>:Kp', '<PV>:Ki', '<PV>:Kd'
# Guarda en la columna valor_actual y refresca ultima_actualizacion

def set_config_value(tag_variable: str, valor: float):
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        # comprobar existencia
        cursor.execute("SELECT 1 FROM configuracion_actual WHERE tag_variable=%s LIMIT 1", (tag_variable,))
        exists = cursor.fetchone() is not None
        if exists:
            cursor.execute(
                """
                UPDATE configuracion_actual
                SET valor_actual=%s, ultima_actualizacion=NOW()
                WHERE tag_variable=%s
                """,
                (valor, tag_variable)
            )
        else:
            cursor.execute(
                """
                INSERT INTO configuracion_actual (tag_variable, valor_actual, ultima_actualizacion)
                VALUES (%s, %s, NOW())
                """,
                (tag_variable, valor)
            )
        conexion.commit()
        cursor.close()
        conexion.close()
        return True
    except Exception as e:
        print(f"set_config_value error for {tag_variable}: {e}")
        return False

# Intervalo de polling del hilo de fondo (más rápido para tiempo real)
POLLING_INTERVAL = 1

# --- ALARMA: LÍMITES GLOBALES EN MEMORIA ---
# Estructura: { "nombre_variable": { "min": valor_min, "max": valor_max } }
# Los valores iniciales se establecen para que puedas probar la funcionalidad inmediatamente
ALARM_LIMITS = {
    "Presión diferencial": {"min": 5.0, "max": 95.0,"unit": "bar"}, 
    "Temperatura del proceso": {"min": 10.0, "max": 70.0,"unit": "°C"},
    "Flujo volumétrico": {"min": 0.5, "max": 20.0,"unit": "m³/s"},
    "Densidad del fluido": {"min": 1.0, "max": 5.0,"unit": "kg/L"},
    "DP Polling Run Time": {"min": 1.0, "max": 5.0,"unit": "s"}, # Solo como ejemplo
}

# --- Alarmas persistentes (DB) ---
ESTATUS_MAP = {
    0: ('Normal', None),
    1: ('H', 'Alarma Alta'),
    2: ('L', 'Alarma Baja'),
    100: ('HH', 'Alarma Muy Alta'),
    101: ('LL', 'Alarma Muy Baja'),
}

Estatus_anterior = 0

# --- Inicialización de Flask y SocketIO ---
app = Flask(__name__)
socketio = SocketIO(app, async_mode='threading', cors_allowed_origins="*")

# Asegurar inicio del hilo de fondo (polling + PID + alarmas)
BACKGROUND_STARTED = False

def start_background_loop_once():
    global BACKGROUND_STARTED
    if not BACKGROUND_STARTED:
        try:
            socketio.start_background_task(background_data_fetch)
            BACKGROUND_STARTED = True
            print("[INIT] Background task started")
        except Exception as e:
            print(f"[INIT] Failed to start background task: {e}")

# --- Helpers de autenticación/BD ---
def ensure_users_table():
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS usuarios (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL UNIQUE,
                password_hash VARCHAR(255) NOT NULL,
                role ENUM('admin','operador','invitado') NOT NULL DEFAULT 'invitado',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """
        )
        conexion.commit()
        cursor.close()
        conexion.close()
    except Exception as e:
        print(f"⚠️ ensure_users_table error: {e}")

def get_user_by_username(username):
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        cursor.execute("SELECT id, username, password_hash, role FROM usuarios WHERE username=%s LIMIT 1", (username,))
        row = cursor.fetchone()
        cursor.close()
        conexion.close()
        return row
    except Exception as e:
        print(f"⚠️ get_user_by_username error: {e}")
        return None

def create_user(username, password, role):
    try:
        ph = generate_password_hash(password)
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute(
            "INSERT INTO usuarios (username, password_hash, role) VALUES (%s, %s, %s)",
            (username, ph, role)
        )
        conexion.commit()
        cursor.close()
        conexion.close()
        return True
    except Exception as e:
        print(f"⚠️ create_user error: {e}")
        return False

def no_auth_required(fn):
    from functools import wraps
    @wraps(fn)
    def wrapper(*args, **kwargs):
        return fn(*args, **kwargs)
    return wrapper

# --- Control del Thread de Polling ---
thread = Thread()
thread_stop_event = Event()

def get_latest_data():
    """Consulta los últimos 5 registros distintos de la DB."""
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        
        # Consulta desde configuracion_actual (siop): mapea a nombre/valor/tiempo para el frontend
        query = """
        SELECT 
            tag_variable AS nombre,
            valor_actual AS valor,
            DATE_FORMAT(ultima_actualizacion, '%H:%i:%s') AS tiempo
        FROM configuracion_actual
        ORDER BY tag_variable;
        """
        cursor.execute(query)
        data = cursor.fetchall()

        # Normalizar tipos para JSON (e.g., Decimal -> float)
        if isinstance(data, list):
            for r in data:
                try:
                    if r.get('valor') is not None:
                        r['valor'] = float(r['valor'])
                    # 'tiempo' ya viene como string por DATE_FORMAT
                except Exception:
                    pass
        
        cursor.close()
        conexion.close()
        return data

    except Exception as e:
        print(f"⚠️ Error al conectar o consultar la base de datos: {e}")
        return None


def evaluar_estado_alarmas():
    """
    Lee Tabla_Configuracion_Alarmas, compara con siop.configuracion_actual y actualiza Estatus y Valor_actual.
    Si el acumulado cambia, invoca escritura_registro_alarma.
    """
    global Estatus_anterior
    estatus_acum = 0

    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)

        cursor.execute(
            """
            SELECT ID, Tag, Nombre, HH_100, H_1, L_2, LL_101, Estatus
            FROM Tabla_Configuracion_Alarmas
            ORDER BY Tag
            """
        )
        filas = cursor.fetchall()

        for fila in filas:
            tag = fila['Tag']
            cursor.execute(
                """
                SELECT valor_actual
                FROM configuracion_actual
                WHERE tag_variable = %s
                LIMIT 1
                """,
                (tag,)
            )
            row_val = cursor.fetchone()
            valor_actual = float(row_val['valor_actual']) if row_val and row_val['valor_actual'] is not None else None

            nuevo_status = 0
            if valor_actual is not None:
                HH = fila.get('HH_100')
                H  = fila.get('H_1')
                L  = fila.get('L_2')
                LL = fila.get('LL_101')

                if HH is not None and valor_actual >= float(HH):
                    nuevo_status = 100
                elif H is not None and valor_actual >= float(H):
                    nuevo_status = 1
                elif LL is not None and valor_actual <= float(LL):
                    nuevo_status = 101
                elif L is not None and valor_actual <= float(L):
                    nuevo_status = 2
                else:
                    nuevo_status = 0

            cursor.execute(
                """
                UPDATE Tabla_Configuracion_Alarmas
                SET Valor_actual = %s, Estatus = %s
                WHERE ID = %s
                """,
                (valor_actual, nuevo_status, fila['ID'])
            )

            estatus_acum += int(nuevo_status)

        conexion.commit()
        cursor.close()
        conexion.close()

        if estatus_acum != Estatus_anterior:
            escritura_registro_alarma(Estatus_anterior, estatus_acum)
            Estatus_anterior = estatus_acum

        return estatus_acum

    except Exception as e:
        print(f"⚠️ evaluar_estado_alarmas error: {e}")
        return None


def escritura_registro_alarma(estatus_ant, estatus_act):
    """
    Registro de alarmas en modo append-only usando SOLO Tabla_Registro_Alarmas.
    Cada cambio genera un INSERT (Activo/Inactivo/cambio de tipo). No se hacen UPDATEs.
    """
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)

        # Leer estatus actual por Tag desde configuración
        cursor.execute(
            """
            SELECT Tag, Estatus
            FROM Tabla_Configuracion_Alarmas
            ORDER BY Tag
            """
        )
        config_rows = cursor.fetchall()
        estatus_por_tag = {r['Tag']: int(r['Estatus'] or 0) for r in config_rows}

        # Helper: Obtiene el último evento por Tag
        def ultimo_evento(tag):
            cursor.execute(
                """
                SELECT Tipo, Estatus
                FROM Tabla_Registro_Alarmas
                WHERE Tag = %s
                ORDER BY Timestamp DESC, ID DESC
                LIMIT 1
                """,
                (tag,)
            )
            return cursor.fetchone() or {}

        # Caso 1: Estatus global vuelve a normal (0)
        if estatus_act == 0:
            for tag in estatus_por_tag.keys():
                prev = ultimo_evento(tag)
                if prev.get('Estatus') == 'Activo':
                    # Cierra la alarma con un evento Inactivo
                    cursor.execute(
                        """
                        INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                        VALUES (%s, %s, %s, 'Inactivo', UTC_TIMESTAMP())
                        """,
                        (prev.get('Tipo') or '', tag, f"Alarma finalizada en {tag}")
                    )
            conexion.commit()
            cursor.close()
            conexion.close()
            return

        # Caso 2: Incremento de alarmas (al subir acumulado)
        if estatus_act > estatus_ant:
            for tag, est in estatus_por_tag.items():
                if est > 0:
                    nuevo_tipo, base_desc = ESTATUS_MAP.get(est, ('', ''))
                    if not nuevo_tipo:
                        continue
                    prev = ultimo_evento(tag)
                    prev_est = prev.get('Estatus')
                    prev_tipo = prev.get('Tipo')
                    if prev_est != 'Activo':
                        # Activación desde inactivo
                        cursor.execute(
                            """
                            INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                            VALUES (%s, %s, %s, 'Activo', UTC_TIMESTAMP())
                            """,
                            (nuevo_tipo, tag, f"{base_desc} en {tag}")
                        )
                    elif prev_tipo != nuevo_tipo:
                        # Cambio de nivel en incremento (p.ej., H -> L): cerrar anterior y abrir nuevo
                    
                        cursor.execute(
                            """
                            INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                            VALUES (%s, %s, %s, 'Activo', UTC_TIMESTAMP())
                            """,
                            (nuevo_tipo, tag, f"Cambio de tipo {prev_tipo} -> {nuevo_tipo} en {tag}")
                        )
            conexion.commit()
        else:
            # Caso 3: Cambio/Decremento
            for tag, est in estatus_por_tag.items():
                prev = ultimo_evento(tag)
                prev_tipo = prev.get('Tipo')
                prev_est = prev.get('Estatus')
                if est == 0:
                    if prev_est == 'Activo':
                        cursor.execute(
                            """
                            INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                            VALUES (%s, %s, %s, 'Inactivo', UTC_TIMESTAMP())
                            """,
                            (prev_tipo or '', tag, f"Alarma finalizada en {tag}")
                        )
                else:
                    nuevo_tipo, base_desc = ESTATUS_MAP.get(est, (prev_tipo, ''))
                    if prev_est != 'Activo':
                        # Estaba inactivo y ahora activo
                        cursor.execute(
                            """
                            INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                            VALUES (%s, %s, %s, 'Activo', UTC_TIMESTAMP())
                            """,
                            (nuevo_tipo or '', tag, f"{base_desc} en {tag}")
                        )
                    elif nuevo_tipo != prev_tipo:
                        # Cambio de nivel: cerrar anterior y abrir nuevo
                       
                        cursor.execute(
                            """
                            INSERT INTO Tabla_Registro_Alarmas (Tipo, Tag, Descripcion, Estatus, Timestamp)
                            VALUES (%s, %s, %s, 'Activo', UTC_TIMESTAMP())
                            """,
                            (nuevo_tipo or '', tag, f"Cambio de tipo {prev_tipo} -> {nuevo_tipo} en {tag}")
                        )
            conexion.commit()

        cursor.close()
        conexion.close()

    except Exception as e:
        print(f"⚠️ escritura_registro_alarma error: {e}")
def background_data_fetch():
    """Thread que periódicamente consulta la DB, verifica alarmas y emite por WebSocket."""
    print(f"✅ Hilo de polling iniciado. Intervalo: {POLLING_INTERVAL}s")
    while not thread_stop_event.isSet():
        data = get_latest_data() # data es una lista de diccionarios (nombre, valor, tiempo)
        
        if data:
            # 1. Emitir los datos de la GRÁFICA (el JSON completo de la DB)
            socketio.emit('update_data', json.dumps(data), namespace='/')

            # 2. Evaluar y actualizar estados de alarmas persistentes
            evaluar_estado_alarmas()

            # 3. Emitir alarmas activas desde la DB
            try:
                conexion = mysql.connector.connect(**DB_CONFIG)
                cursor = conexion.cursor(dictionary=True)
                cursor.execute(
                    """
                    SELECT ID, Tipo, Tag, Descripcion, Estatus,
                           DATE_FORMAT(Timestamp, '%Y-%m-%d %H:%i:%s') AS Timestamp
                    FROM Tabla_Registro_Alarmas
                    WHERE Estatus = 'Activo'
                    ORDER BY Timestamp DESC
                    """
                )
                activas = cursor.fetchall()
                cursor.close()
                conexion.close()
            except Exception as e:
                print(f"⚠️ error consultando alarmas activas: {e}")
                activas = []

            socketio.emit('alarm_notification', json.dumps(activas), namespace='/')

        # Asegurar que el PID esté cargado desde DB si no existe (soporte tras reinicios)
        try:
            ensure_pid_loaded('default')
        except Exception:
            pass

        # 4. Ejecutar pasos PID SOLO en modo AUTOMATIC
        try:
            # CRÍTICO: No ejecutar PID si estamos en MANUAL para evitar acumulación de error integral
            if CONTROL_MODE == 'AUTOMATIC':
                now_ts = time.time()
                for cid, ctrl in list(PID_CONTROLLERS.items()):
                    pid = ctrl.get('pid')
                    pv_tag = ctrl.get('pv_tag')
                    ao_tag = ctrl.get('ao_tag')
                    st = float(ctrl.get('sample_time') or 1.0)
                    last_ts = ctrl.get('last_ts', 0.0)
                    if now_ts - last_ts < st:
                        continue
                    # leer PV desde configuracion_actual
                    try:
                        conexion = mysql.connector.connect(**DB_CONFIG)
                        cursor = conexion.cursor()
                        cursor.execute("SELECT valor_actual FROM configuracion_actual WHERE tag_variable=%s LIMIT 1", (pv_tag,))
                        row = cursor.fetchone()
                        cursor.close()
                        conexion.close()
                        pv = float(row[0]) if row and row[0] is not None else 0.0
                    except Exception as _e:
                        pv = 0.0
                    if pid is None:
                        continue
                    try:
                        u = float(pid(pv))
                    except Exception:
                        continue
                    ctrl['last_ts'] = now_ts
                    # Persistir error y tunings en cada paso
                    try:
                        set_config_value("Kp", float(getattr(pid, 'Kp', pid.tunings[0])))
                        set_config_value("Ki", float(getattr(pid, 'Ki', pid.tunings[1])))
                        set_config_value("Kd", float(getattr(pid, 'Kd', pid.tunings[2])))
                    except Exception:
                        pass
                    try:
                        err = float(pid.setpoint - pv)
                        set_config_value("error", err)
                    except Exception:
                        pass
                    # Escribir salida al AO-Tag
                    if ao_tag:
                        try:
                            set_config_value(str(ao_tag), float(u))
                        except Exception as _e:
                            pass
        except Exception as _e:
            pass
        
        socketio.sleep(POLLING_INTERVAL)


# --- Rutas de Flask ---
@app.route('/')
def index():
    """Sirve el archivo HTML del frontend."""
    try:
        start_background_loop_once()
    except Exception:
        pass
    return render_template('index.html')

# --- Datos más recientes para la gráfica (fallback de polling) ---
@app.get('/api/latest')
def api_latest():
    try:
        data = get_latest_data() or []
        return jsonify(data), 200
    except Exception as e:
        print(f"/api/latest error: {e}")
        return jsonify([]), 200

# --- API de modo de control (global) ---
@app.get('/api/mode')
def api_get_mode():
    try:
        return jsonify({ 'mode': CONTROL_MODE }), 200
    except Exception:
        return jsonify({ 'mode': 'AUTOMATIC' }), 200

@app.post('/api/mode')
def api_set_mode():
    global CONTROL_MODE
    try:
        payload = request.get_json(silent=True) or {}
        mode = str(payload.get('mode','')).upper()
        if mode not in ('AUTOMATIC','MANUAL'):
            return jsonify({ 'success': False, 'message': 'Modo inválido' }), 400
        CONTROL_MODE = mode
        save_server_state()
        return jsonify({ 'success': True, 'mode': CONTROL_MODE }), 200
    except Exception as e:
        print(f"/api/mode error: {e}")
        return jsonify({ 'success': False }), 500

# --- Utilidades PID / Tags ---
@app.get('/api/tags')
def api_list_tags():
    """Lista tags disponibles desde configuracion_actual para selects del frontend."""
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute("SELECT tag_variable FROM configuracion_actual ORDER BY tag_variable")
        rows = [r[0] for r in cursor.fetchall()]
        cursor.close()
        conexion.close()
        return jsonify({ 'success': True, 'tags': rows }), 200
    except Exception as e:
        print(f"/api/tags error: {e}")
        return jsonify({ 'success': False, 'tags': [] }), 200

# --- Operación MANUAL: aplicar salida y notificar ---
@app.post('/api/manual/output')
def api_manual_output():
    """Aplica un valor manual (0-100 %) al AO-Tag actual, cambia a MANUAL y lo notifica por WebSocket."""
    global CONTROL_MODE, LAST_MANUAL_OUTPUT
    try:
        data = request.get_json(silent=True) or {}
        control_id = str(data.get('id') or 'default')
        percent = float(data.get('percent'))
        percent = max(0.0, min(100.0, percent))
    except Exception:
        return jsonify({ 'success': False, 'message': 'percent inválido' }), 400

    ctrl = PID_CONTROLLERS.get(control_id)
    if not ctrl:
        try:
            ensure_pid_loaded(control_id)
            ctrl = PID_CONTROLLERS.get(control_id)
        except Exception:
            ctrl = None
    # Permitir especificar ao_tag directo o usar fallback global 'AO-01'
    req_ao_tag = str((data.get('ao_tag') or '')).strip()
    ao_tag = req_ao_tag or (ctrl.get('ao_tag') if ctrl else None) or 'AO-01'

    # Cambiar a MANUAL y escribir salida manual
    CONTROL_MODE = 'MANUAL'
    save_server_state()
    LAST_MANUAL_OUTPUT = percent
    try:
        ok = set_config_value(str(ao_tag), float(percent))
        if not ok:
            return jsonify({ 'success': False, 'message': 'Fallo al escribir AO en BD' }), 500
    except Exception:
        return jsonify({ 'success': False, 'message': 'Error al escribir AO manual' }), 500

    # Emitir display/aviso y refrescar datos
    try:
        socketio.emit('manual_output_applied', json.dumps({ 'id': control_id, 'ao_tag': ao_tag, 'percent': percent }), namespace='/')
        latest = get_latest_data()
        if latest:
            socketio.emit('update_data', json.dumps(latest), namespace='/')
    except Exception:
        pass

    # Leer de vuelta el valor en BD para confirmar
    db_val = None
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute("SELECT valor_actual FROM configuracion_actual WHERE tag_variable=%s LIMIT 1", (str(ao_tag),))
        row = cursor.fetchone()
        cursor.close()
        conexion.close()
        if row and row[0] is not None:
            db_val = float(row[0])
    except Exception:
        pass

    return jsonify({ 'success': True, 'mode': CONTROL_MODE, 'ao_tag': ao_tag, 'percent': percent, 'db_value': db_val }), 200

@app.post('/api/pid/init')
def api_pid_init():
    """Inicializa o reinicia un controlador PID en memoria y persiste SP/Kp/Ki/Kd en configuracion_actual."""
    if PID is None:
        return jsonify({ 'success': False, 'message': 'simple_pid no instalado' }), 500
    data = request.get_json(silent=True) or {}
    control_id = str(data.get('id') or 'default')
    pv_tag = str(data.get('pv_tag') or '').strip()
    ao_tag = str(data.get('ao_tag') or '') or None
    try:
        kp = float(data.get('kp', 1.0))
        ki = float(data.get('ki', 0.0))
        kd = float(data.get('kd', 0.0))
        set_point = float(data.get('set_point', 0.0))
        sample_time = float(data.get('sample_time', 1.0))
    except Exception:
        return jsonify({ 'success': False, 'message': 'Parámetros numéricos inválidos' }), 400
    if not pv_tag:
        return jsonify({ 'success': False, 'message': 'pv_tag requerido' }), 400
    pid = PID(kp, ki, kd, setpoint=set_point, sample_time=sample_time)
    pid.output_limits = (0, 100)  # Señal de control en %
    PID_CONTROLLERS[control_id] = { 'pid': pid, 'pv_tag': pv_tag, 'ao_tag': ao_tag, 'sample_time': sample_time }

    # Persistir parámetros en configuracion_actual (tags planos)
    set_config_value("SP", set_point)
    set_config_value("Kp", kp)
    set_config_value("Ki", ki)
    set_config_value("Kd", kd)
    set_config_value("Ts", sample_time)
    # No guardar PV/AO tags en configuracion_actual porque es numérica
    # NO cambiar el modo al inicializar - respetar el modo actual

    return jsonify({ 'success': True, 'id': control_id, 'mode': CONTROL_MODE }), 200

@app.post('/api/pid/update')
def api_pid_update():
    """Actualiza parámetros de un PID existente y persiste SP/Kp/Ki/Kd en configuracion_actual."""
    if PID is None:
        return jsonify({ 'success': False, 'message': 'simple_pid no instalado' }), 500
    data = request.get_json(silent=True) or {}
    control_id = str(data.get('id') or 'default')
    ctrl = PID_CONTROLLERS.get(control_id)
    if not ctrl:
        ensure_pid_loaded(control_id)
        ctrl = PID_CONTROLLERS.get(control_id)
    if not ctrl:
        return jsonify({ 'success': False, 'message': 'PID no inicializado' }), 400
    pid = ctrl['pid']
    pv_tag = ctrl['pv_tag']

    # Actualizar tunings
    if 'kp' in data or 'ki' in data or 'kd' in data:
        kp = float(data.get('kp', pid.Kp))
        ki = float(data.get('ki', pid.Ki))
        kd = float(data.get('kd', pid.Kd))
        pid.tunings = (kp, ki, kd)
        # Persistir si vinieron (tags planos)
        if 'kp' in data: set_config_value("Kp", float(data.get('kp')))
        if 'ki' in data: set_config_value("Ki", float(data.get('ki')))
        if 'kd' in data: set_config_value("Kd", float(data.get('kd')))

    # Set point
    if 'set_point' in data:
        sp = float(data.get('set_point'))
        pid.setpoint = sp
        set_config_value("SP", sp)

    # Otros parámetros
    if 'sample_time' in data:
        st = float(data.get('sample_time'))
        pid.sample_time = st
        ctrl['sample_time'] = st
        set_config_value("Ts", st)
    if 'pv_tag' in data:
        ctrl['pv_tag'] = str(data.get('pv_tag'))
        pv_tag = ctrl['pv_tag']  # actualizar referencia para futuras escrituras
        # No persistimos PV_TAG en tabla numérica
    if 'ao_tag' in data:
        ctrl['ao_tag'] = str(data.get('ao_tag') or '') or None
        # No persistimos AO_TAG en tabla numérica

    return jsonify({ 'success': True }), 200

@app.get('/api/pid/step')
def api_pid_step():
    """Ejecuta un paso de control: lee PV desde configuracion_actual y devuelve métricas PID."""
    if PID is None:
        return jsonify({ 'success': False, 'message': 'simple_pid no instalado' }), 500
    control_id = request.args.get('id', 'default')
    ctrl = PID_CONTROLLERS.get(control_id)
    if not ctrl:
        # Intentar cargar desde la configuración persistida
        try:
            ensure_pid_loaded(control_id)
        except Exception:
            pass
        ctrl = PID_CONTROLLERS.get(control_id)
    if not ctrl:
        return jsonify({ 'success': False, 'message': 'PID no inicializado' }), 400
    pv_tag = ctrl['pv_tag']
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute("SELECT valor_actual, ultima_actualizacion FROM configuracion_actual WHERE tag_variable=%s LIMIT 1", (pv_tag,))
        row = cursor.fetchone()
        cursor.close()
        conexion.close()
        if not row:
            return jsonify({ 'success': False, 'message': f'Tag {pv_tag} no encontrado' }), 404
        pv = float(row[0]) if row[0] is not None else 0.0
        ts = str(row[1]) if row[1] else None
    except Exception as e:
        print(f"/api/pid/step DB error: {e}")
        return jsonify({ 'success': False, 'message': 'Error DB' }), 500

    pid = ctrl['pid']
    u = pid(pv)
    # Obtener componentes P, I, D si la versión lo soporta
    p_term = i_term = d_term = None
    try:
        comps = pid.components
        if isinstance(comps, tuple) and len(comps) == 3:
            p_term, i_term, d_term = comps
    except Exception:
        pass
    # Persistir error y tunings en configuracion_actual (siempre)
    try:
        set_config_value("Kp", float(getattr(pid, 'Kp', pid.tunings[0])))
        set_config_value("Ki", float(getattr(pid, 'Ki', pid.tunings[1])))
        set_config_value("Kd", float(getattr(pid, 'Kd', pid.tunings[2])))
    except Exception:
        pass
    error = pid.setpoint - pv
    try:
        set_config_value("error", float(error))
    except Exception:
        pass

    # Si estamos en AUTOMATIC, persistir salida al AO_TAG inmediatamente
    try:
        ao_tag = ctrl.get('ao_tag')
        if CONTROL_MODE == 'AUTOMATIC' and ao_tag:
            set_config_value(str(ao_tag), float(u))
            # Emitir actualización inmediata al front
            try:
                latest = get_latest_data()
                if latest:
                    socketio.emit('update_data', json.dumps(latest), namespace='/')
            except Exception:
                pass
        elif CONTROL_MODE == 'MANUAL' and ao_tag:
            # En modo MANUAL, la salida que reportamos debe ser la real de la BD, no la calculada por el PID
            # Esto corrige que el frontend muestre 100% cuando en realidad está en 20%
            real_val = get_config_float(str(ao_tag))
            if real_val is not None:
                u = real_val
    except Exception:
        pass

    return jsonify({
        'success': True,
        'id': control_id,
        'pv_tag': pv_tag,
        'pv': pv,
        'timestamp': ts,
        'set_point': pid.setpoint,
        'output': u,
        'p': p_term,
        'i': i_term,
        'd': d_term,
        'error': error,
        'mode': CONTROL_MODE 
    }), 200
    
# --- Configuracion actual: obtener valor_actual por tag ---
@app.get('/api/config/<tag>')
def api_get_config(tag):
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT tag_variable, valor_actual, ultima_actualizacion
            FROM configuracion_actual
            WHERE tag_variable = %s
            LIMIT 1
            """,
            (tag,)
        )
        row = cursor.fetchone()
        cursor.close()
        conexion.close()
        if not row:
            return jsonify({ 'found': False }), 404
        # Normalizar tipo numérico
        valor_actual = row.get('valor_actual')
        try:
            valor_actual = float(valor_actual) if valor_actual is not None else None
        except Exception:
            pass
        return jsonify({
            'found': True,
            'tag': row.get('tag_variable'),
            'valor_actual': valor_actual,
            'ultima_actualizacion': str(row.get('ultima_actualizacion')) if row.get('ultima_actualizacion') else None,
        }), 200
    except Exception as e:
        print(f"⚠️ /api/config/<tag> error: {e}")
        return jsonify({ 'found': False, 'error': 'internal_error' }), 500

# --- Configuración y Log de Alarmas (API) ---
@app.get('/api/alarm_config')
def api_alarm_config_get():
    try:
        # Asegura que Valor_actual y Estatus estén frescos incluso si el hilo de SocketIO no está activo
        try:
            evaluar_estado_alarmas()
        except Exception as _e:
            print(f"eval before /api/alarm_config warning: {_e}")
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT ID, Tag, Nombre, Valor_actual, HH_100, H_1, L_2, LL_101, Estatus,
                   DATE_FORMAT(UpdatedAt, '%Y-%m-%d %H:%i:%s') AS UpdatedAt
            FROM Tabla_Configuracion_Alarmas
            ORDER BY Tag
            """
        )
        rows = cursor.fetchall()
        cursor.close()
        conexion.close()
        for r in rows:
            for k in ['Valor_actual','HH_100','H_1','L_2','LL_101']:
                if r.get(k) is not None:
                    try:
                        r[k] = float(r[k])
                    except Exception:
                        pass
            r['Estatus'] = int(r.get('Estatus') or 0)
        return jsonify(rows), 200
    except Exception as e:
        print(f"⚠️ /api/alarm_config GET error: {e}")
        return jsonify([]), 200


@app.post('/api/alarm_config')
def api_alarm_config_post():
    """
    Body: array de objetos { Tag, Nombre?, HH_100, H_1, L_2, LL_101 }
    UPDATE si existe, INSERT si no.
    """
    try:
        payload = request.get_json(silent=True) or []
        if not isinstance(payload, list):
            return jsonify({'success': False, 'message': 'Se requiere un arreglo de configuraciones'}), 400

        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()

        for item in payload:
            try:
                tag = str(item.get('Tag', '')).strip()
                if not tag:
                    continue
                    
                nombre = item.get('Nombre', '').strip()
                HH = float(item.get('HH_100', 0))
                H = float(item.get('H_1', 0))
                L = float(item.get('L_2', 0))
                LL = float(item.get('LL_101', 0))

                # Verificar si el tag ya existe
                cursor.execute("SELECT ID, Tag FROM Tabla_Configuracion_Alarmas WHERE Tag = %s LIMIT 1", (tag,))
                existing = cursor.fetchone()

                if existing:
                    # Actualizar configuración existente
                    cursor.execute(
                        """
                        UPDATE Tabla_Configuracion_Alarmas
                        SET Nombre = %s, HH_100 = %s, H_1 = %s, L_2 = %s, LL_101 = %s,
                            UpdatedAt = NOW()
                        WHERE Tag = %s
                        """,
                        (nombre or None, HH, H, L, LL, tag)
                    )
                    action = 'UPDATE'
                else:
                    # Insertar nueva configuración
                    cursor.execute(
                        """
                        INSERT INTO Tabla_Configuracion_Alarmas 
                        (Tag, Nombre, HH_100, H_1, L_2, LL_101, Estatus, CreatedAt, UpdatedAt)
                        VALUES (%s, %s, %s, %s, %s, %s, 0, NOW(), NOW())
                        """,
                        (tag, nombre or None, HH, H, L, LL)
                    )
                    action = 'INSERT'

                # Registrar en el historial de cambios
              # cursor.execute(
#     """
#     INSERT INTO Tabla_Historico_Config_Alarmas
#     (Tag, Nombre, HH_100, H_1, L_2, LL_101, Accion, Timestamp, Usuario)
#     VALUES (%s, %s, %s, %s, %s, %s, %s, NOW(), %s)
#     """,
#     (tag, nombre or None, HH, H, L, LL, action, 'sistema')
# )

            except ValueError as ve:
                print(f"Error de valor en los datos: {ve}")
                continue
            except Exception as e:
                print(f"Error procesando item {item}: {e}")
                continue

        conexion.commit()
        cursor.close()
        conexion.close()
        
        return jsonify({
            'success': True,
            'message': 'Configuración guardada exitosamente'
        }), 200

    except mysql.connector.Error as db_err:
        print(f"Error de base de datos: {db_err}")
        return jsonify({
            'success': False,
            'message': 'Error al guardar en la base de datos',
            'error': str(db_err)
        }), 500
    except Exception as e:
        print(f"Error inesperado: {e}")
        return jsonify({
            'success': False,
            'message': 'Error interno del servidor',
            'error': str(e)
        }), 500


@app.get('/api/alarm_log')
def api_alarm_log_get():
    """
    Obtiene el registro de alarmas con filtros opcionales.
    Parámetros opcionales:
    - limit: Número máximo de registros a devolver (por defecto: 500)
    - tag: Filtrar por un tag específico
    - start_date: Fecha de inicio (formato: YYYY-MM-DD)
    - end_date: Fecha de fin (formato: YYYY-MM-DD)
    - status: Filtrar por estado ('Activo' o 'Inactivo')
    """
    try:
        # Obtener parámetros de la solicitud
        limit = min(int(request.args.get('limit', 500)), 1000)  # Máximo 1000 registros
        tag = request.args.get('tag')
        # Soportar fecha y hora con 'start'/'end' además de fecha-only con 'start_date'/'end_date'
        start = request.args.get('start')  # YYYY-MM-DD HH:MM[:SS]
        end = request.args.get('end')
        start_date = request.args.get('start_date')
        end_date = request.args.get('end_date')
        status = request.args.get('status')

        # Construir la consulta SQL con parámetros
        # Nota: usamos backticks en `Timestamp` y el LIMIT se inserta como entero validado
        query = """
            SELECT 
                ID, 
                Tipo, 
                Tag, 
                Descripcion, 
                Estatus,
                DATE_FORMAT(`Timestamp`, '%Y-%m-%d %H:%i:%s') AS Timestamp
            FROM Tabla_Registro_Alarmas
            WHERE 1=1
        """
        params = []

        # Aplicar filtros
        if tag:
            query += " AND Tag = %s"
            params.append(tag)
        
        if status and status in ['Activo', 'Inactivo']:
            query += " AND Estatus = %s"
            params.append(status)
        
        if start:
            query += " AND `Timestamp` >= %s"
            params.append(start)
        elif start_date:
            query += " AND DATE(`Timestamp`) >= %s"
            params.append(start_date)
        
        if end:
            query += " AND `Timestamp` <= %s"
            params.append(end)
        elif end_date:
            query += " AND DATE(`Timestamp`) <= %s"
            params.append(end_date)

        # Ordenar y limitar (inline LIMIT integer)
        query += f" ORDER BY `Timestamp` DESC LIMIT {int(limit)}"

        # Ejecutar la consulta
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        
        # Usar parámetros para prevenir inyección SQL (excepto LIMIT)
        cursor.execute(query, tuple(params))
        
        rows = cursor.fetchall()
        
        # Cerrar conexiones
        cursor.close()
        conexion.close()
        
        # Registrar la consulta en el log (opcional)
        print(f"Consulta de registro de alarmas: {len(rows)} registros devueltos")
        
        return jsonify({
            'success': True,
            'data': rows,
            'count': len(rows)
        }), 200

    except mysql.connector.Error as db_err:
        print(f"Error de base de datos en /api/alarm_log: {db_err}")
        return jsonify({
            'success': False,
            'message': 'Error al consultar el registro de alarmas',
            'error': str(db_err)
        }), 500
        
    except Exception as e:
        print(f"Error inesperado en /api/alarm_log: {e}")
        return jsonify({
            'success': False,
            'message': 'Error interno del servidor',
            'error': str(e)
        }), 500


@app.get('/api/alarm_history/export')
def export_alarm_history():
    """Exporta el histórico completo de Tabla_Registro_Alarmas a un archivo Excel XLSX."""
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        # Filtros opcionales de fecha y hora (preferir 'start'/'end'). Compatibilidad con fecha-only
        start = request.args.get('start')  # esperado: YYYY-MM-DD HH:MM[:SS]
        end = request.args.get('end')
        start_date = request.args.get('start_date')  # formato esperado: YYYY-MM-DD
        end_date = request.args.get('end_date')      # formato esperado: YYYY-MM-DD

        query = (
            "SELECT ID, Tipo, Tag, Descripcion, Estatus, "
            "DATE_FORMAT(`Timestamp`, '%Y-%m-%d %H:%i:%s') AS Timestamp "
            "FROM Tabla_Registro_Alarmas WHERE 1=1 "
        )
        params = []
        if start:
            query += " AND `Timestamp` >= %s"
            params.append(start)
        elif start_date:
            query += " AND DATE(`Timestamp`) >= %s"
            params.append(start_date)
        if end:
            query += " AND `Timestamp` <= %s"
            params.append(end)
        elif end_date:
            query += " AND DATE(`Timestamp`) <= %s"
            params.append(end_date)
        query += " ORDER BY `Timestamp` DESC"

        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        conexion.close()
    except Exception as e:
        print(f"/api/alarm_history/export DB error: {e}")
        return jsonify({
            'success': False,
            'message': 'Error al consultar el histórico de alarmas',
            'error': str(e)
        }), 500

    # Convertir los registros a DataFrame con las columnas requeridas
    df = pd.DataFrame(rows, columns=["ID", "Tipo", "Tag", "Descripcion", "Estatus", "Timestamp"])

    # Generar el archivo Excel completamente en memoria
    output = BytesIO()
    with pd.ExcelWriter(output, engine="xlsxwriter") as writer:
        df.to_excel(writer, index=False, sheet_name="HistoricoAlarmas")
    output.seek(0)

    # Enviar el archivo Excel como descarga
    return send_file(
        output,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name="Historico_Alarmas_SIOP.xlsx"
    )


@app.get('/api/reports')
def api_reports():
    """Devuelve datos agregados desde valores_agregados para la vista Reports.

    Mapea a la estructura esperada por el frontend: id, name, date, status, value.
    """
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)

        # Filtros opcionales: rango de fecha/hora
        # Compatibilidad: start/end (YYYY-MM-DD HH:MM[:SS]) o start_date/end_date (YYYY-MM-DD)
        start = request.args.get('start')
        end = request.args.get('end')
        start_date = request.args.get('start_date')
        end_date = request.args.get('end_date')
        limit = request.args.get('limit', None)

        where = []
        params = []

        if start:
            where.append("fecha_lote >= %s")
            params.append(start)
        elif start_date:
            where.append("DATE(fecha_lote) >= %s")
            params.append(start_date)

        if end:
            where.append("fecha_lote <= %s")
            params.append(end)
        elif end_date:
            where.append("DATE(fecha_lote) <= %s")
            params.append(end_date)

        where_clause = ("WHERE " + " AND ".join(where)) if where else ""

        order_clause = "ORDER BY fecha_lote DESC, tag_variable"

        limit_clause = ""
        try:
            if limit is not None:
                lim = max(1, min(int(limit), 10000))
                limit_clause = f" LIMIT {lim}"
        except Exception:
            pass

        query = f"""
            SELECT
                tag_variable,
                promedio_valor,
                fecha_lote,
                unidad,
                tipo_dato
            FROM valores_agregados
            {where_clause}
            {order_clause}
            {limit_clause}
        """

        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        conexion.close()
    except Exception as e:
        print(f"/api/reports DB error: {e}")
        return jsonify([]), 500

    # Adaptar al formato usado en el componente Reports
    data = []
    for idx, r in enumerate(rows, start=1):
        try:
            valor = r.get('promedio_valor')
            try:
                valor = float(valor) if valor is not None else None
            except Exception:
                pass
            data.append({
                'id': idx,
                'name': r.get('tag_variable'),
                'date': str(r.get('fecha_lote')) if r.get('fecha_lote') is not None else None,
                'status': r.get('tipo_dato') or 'ok',
                'value': valor,
                'unidad': r.get('unidad'),
                'tipo_dato': r.get('tipo_dato'),
            })
        except Exception:
            continue

    return jsonify(data), 200


@app.get('/api/reports/export')
def export_reports():
    """Exporta datos de valores_agregados a Excel en una sola hoja, según el rango filtrado."""
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)

        # Filtros opcionales: preferir 'start'/'end' con fecha y hora; compatibilidad con 'start_date'/'end_date'
        start = request.args.get('start')  # esperado: YYYY-MM-DD HH:MM[:SS]
        end = request.args.get('end')
        start_date = request.args.get('start_date')  # YYYY-MM-DD
        end_date = request.args.get('end_date')
        status = request.args.get('status')  # 'ok' | 'error' | 'all' | None
        q = request.args.get('q')

        where = []
        params = []
        if start:
            where.append("fecha_lote >= %s")
            params.append(start)
        elif start_date:
            where.append("DATE(fecha_lote) >= %s")
            params.append(start_date)
        if end:
            where.append("fecha_lote <= %s")
            params.append(end)
        elif end_date:
            where.append("DATE(fecha_lote) <= %s")
            params.append(end_date)

        # Filtro por status (si provisto y distinto de 'all')
        if status and status.lower() in ('ok','error'):
            where.append("tipo_dato = %s")
            params.append(status.lower())

        # Filtro de búsqueda libre similar al frontend (sobre tag y fecha formateada)
        if q:
            where.append("(tag_variable LIKE %s OR DATE_FORMAT(fecha_lote, '%Y-%m-%d %H:%i:%s') LIKE %s)")
            like = f"%{q}%"
            params.extend([like, like])

        where_clause = ("WHERE " + " AND ".join(where)) if where else ""
        query = f"""
            SELECT
                tag_variable,
                promedio_valor,
                fecha_lote,
                unidad,
                tipo_dato
            FROM valores_agregados
            {where_clause}
            ORDER BY fecha_lote DESC, tag_variable
        """

        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()
        cursor.close()
        conexion.close()
    except Exception as e:
        print(f"/api/reports/export DB error: {e}")
        return jsonify({
            'success': False,
            'message': 'Error al consultar los datos de reports',
            'error': str(e)
        }), 500

    # Generar el archivo Excel completamente en memoria (una sola hoja)
    output = BytesIO()
    with pd.ExcelWriter(output, engine="xlsxwriter") as writer:
        df = pd.DataFrame(rows, columns=[
            "tag_variable",
            "promedio_valor",
            "fecha_lote",
            "unidad",
            "tipo_dato",
        ])
        # Asegurar tipo datetime para fecha_lote
        if 'fecha_lote' in df.columns:
            try:
                df['fecha_lote'] = pd.to_datetime(df['fecha_lote'])
            except Exception:
                pass
        sheet_name = "Reporte"
        df.to_excel(writer, index=False, sheet_name=sheet_name)
        # Formato y ancho de columnas para evitar ### en Excel
        try:
            workbook  = writer.book
            worksheet = writer.sheets[sheet_name]
            date_fmt = workbook.add_format({ 'num_format': 'yyyy-mm-dd hh:mm:ss' })
            # Buscar índice de columna fecha_lote
            cols = list(df.columns)
            if 'fecha_lote' in cols:
                col_idx = cols.index('fecha_lote')
                worksheet.set_column(col_idx, col_idx, 20, date_fmt)
            # Anchos razonables para otras columnas
            if 'tag_variable' in cols:
                i = cols.index('tag_variable'); worksheet.set_column(i, i, 20)
            if 'promedio_valor' in cols:
                i = cols.index('promedio_valor'); worksheet.set_column(i, i, 16)
            if 'unidad' in cols:
                i = cols.index('unidad'); worksheet.set_column(i, i, 12)
            if 'tipo_dato' in cols:
                i = cols.index('tipo_dato'); worksheet.set_column(i, i, 12)
        except Exception:
            pass
    output.seek(0)

    return send_file(
        output,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name="Reporte_SIOP.xlsx"
    )

# --- Histórico de configuración de alarmas (append-only) ---
@app.get('/api/alarm_config_history')


# --- Eventos de SocketIO ---

@socketio.on('connect')
def handle_connect():
    """Se ejecuta cuando un cliente se conecta por SocketIO."""
    global thread
    print('🔌 Cliente conectado')
    
    # Inicia el thread de polling solo si no está corriendo
    if not thread.is_alive():
        thread = socketio.start_background_task(target=background_data_fetch)

@socketio.on('disconnect')
def handle_disconnect():
    """Se ejecuta cuando un cliente se desconecta."""
    print('Cliente desconectado ❌')

@socketio.on('set_alarm_limit')
def handle_set_alarm(data):
    """Recibe y actualiza los límites de alarma desde el frontend."""
    global ALARM_LIMITS
    
    variable_name = data.get('name')
    min_val = data.get('min')
    max_val = data.get('max')
    
    # Intenta convertir a float, si falla, asume que es una cadena o nulo
    try:
        min_val = float(min_val)
        max_val = float(max_val)
    except (TypeError, ValueError):
        # Manejo de error si los valores no son numéricos
        emit('alarm_config_status', {'success': False, 'message': 'Valores no numéricos recibidos'})
        return 

    if variable_name and min_val is not None and max_val is not None:
        # Asegúrate de que el nombre de la variable exista
        if variable_name in ALARM_LIMITS:
            ALARM_LIMITS[variable_name] = {"min": min_val, "max": max_val}
            print(f"✅ Límites de alarma actualizados para {variable_name}: MIN={min_val}, MAX={max_val}")
            
            # (Opcional) Envía confirmación al cliente
            emit('alarm_config_status', {'success': True, 'message': f'Límites actualizados para {variable_name}'})
            
        else:
             emit('alarm_config_status', {'success': False, 'message': f'Variable {variable_name} no encontrada'})
    else:
        emit('alarm_config_status', {'success': False, 'message': 'Datos de configuración incompletos'})


# --- Endpoint para eliminar todas las alarmas ---
@app.post('/api/remove_all_alarms')
def api_remove_all_alarms():
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        
        # Ejecutar la eliminación de todos los registros
        cursor.execute("DELETE FROM Tabla_Registro_Alarmas")
        deleted_count = cursor.rowcount
        
        conexion.commit()
        cursor.close()
        conexion.close()
        
        return jsonify({
            'success': True,
            'message': f'Se eliminaron todos los registros de alarma ({deleted_count} eliminados)',
            'deleted_count': deleted_count
        })
        
    except mysql.connector.Error as db_err:
        print(f"Error de base de datos al eliminar todas las alarmas: {db_err}")
        return jsonify({
            'success': False,
            'message': 'Error al eliminar todos los registros de alarma',
            'error': str(db_err)
        }), 500
    except Exception as e:
        print(f"Error inesperado al eliminar todas las alarmas: {e}")
        return jsonify({
            'success': False,
            'message': 'Error interno del servidor',
            'error': str(e)
        }), 500


# --- Endpoint para eliminar alarmas seleccionadas ---
@app.post('/api/remove_alarms')
def api_remove_selected_alarms():
    try:
        payload = request.get_json(silent=True) or {}
        ids = payload.get('ids')
        if not ids or not isinstance(ids, list):
            return jsonify({'success': False, 'message': 'Se requiere arreglo ids'}), 400
        # Filtrar a enteros únicos
        id_list = sorted({int(i) for i in ids if str(i).isdigit()})
        if not id_list:
            return jsonify({'success': False, 'message': 'Lista de ids vacía'}), 400

        placeholders = ','.join(['%s'] * len(id_list))

        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor()
        cursor.execute(f"DELETE FROM Tabla_Registro_Alarmas WHERE ID IN ({placeholders})", tuple(id_list))
        deleted_count = cursor.rowcount
        conexion.commit()
        cursor.close()
        conexion.close()

        return jsonify({'success': True, 'deleted_count': deleted_count}), 200

    except mysql.connector.Error as db_err:
        print(f"Error de base de datos al eliminar registros seleccionados: {db_err}")
        return jsonify({'success': False, 'message': 'Error de base de datos', 'error': str(db_err)}), 500
    except Exception as e:
        print(f"Error inesperado al eliminar registros seleccionados: {e}")
        return jsonify({'success': False, 'message': 'Error interno', 'error': str(e)}), 500


# --- Endpoint para actualizar/insertar dato ---
@app.post('/api/update')
def api_update_value():
    try:
        payload = request.get_json(silent=True) or {}
        # Soportar dos formas de payload:
        # 1) { nombre, valor } -> inserta en registros (compatibilidad previa)
        # 2) { tag, valor } -> actualiza configuracion_actual.valor_actual para ese tag
        tag = payload.get('tag')
        nombre = payload.get('nombre')
        valor = payload.get('valor')

        # Validación de valor numérico
        try:
            valor_float = float(valor) if valor is not None else None
        except (TypeError, ValueError):
            return jsonify({ 'success': False, 'message': 'valor debe ser numérico' }), 400

        # Caso 2: actualización de tag en configuracion_actual
        if tag:
            ok = set_config_value(str(tag), valor_float if valor_float is not None else 0.0)
            if ok:
                # Emitir actualización inmediata por Socket.IO para reflejar el cambio manual
                try:
                    latest = get_latest_data() or []
                    socketio.emit('update_data', json.dumps(latest), namespace='/')
                except Exception as _e:
                    pass
                return jsonify({ 'success': True }), 200
            return jsonify({ 'success': False }), 500

        # Caso 1: compat nombre/valor -> insertar en registros
        if not nombre:
            return jsonify({ 'success': False, 'message': 'nombre o tag requerido' }), 400
        try:
            conexion = mysql.connector.connect(**DB_CONFIG)
            cursor = conexion.cursor()
            cursor.execute(
                """
                INSERT INTO registros (nombre, valor, fecha_hora)
                VALUES (%s, %s, NOW())
                """,
                (nombre, valor_float)
            )
            conexion.commit()
            cursor.close()
            conexion.close()
            return jsonify({ 'success': True }), 200
        except Exception as e:
            print(f"insert registros error: {e}")
            return jsonify({ 'success': False, 'message': 'error interno' }), 500
    except Exception as e:
        print(f"⚠️ /api/update error: {e}")
        return jsonify({ 'success': False, 'message': 'error interno' }), 500


@app.route('/api/trends/historical', methods=['GET'])
def get_historical_trend_data():
    """
    API para cargar datos históricos de tendencias (ej. últimas 3 horas)
    desde Tabla_Historico_Tags, formateados para ECharts (timestamp en ms).
    """
    HOURS_TO_LOAD = 3 # Tiempo de histórico a cargar
    
    # Tags relevantes que se muestran en dashboard_echarts.js
    RELEVANT_TAGS = ['Test1', 'Test2', 'Test3', 'Presion_Bar', 'Flujo_LPM']
    
    try:
        conexion = mysql.connector.connect(**DB_CONFIG)
        cursor = conexion.cursor(dictionary=True)
        
        # Consulta: Filtra por tags, rango de tiempo, y convierte fecha a timestamp.
        query = f"""
        SELECT 
            tag_variable,
            promedio_valor,
            UNIX_TIMESTAMP(fecha_lote) * 1000 AS timestamp_ms
        FROM valores_agregados
        WHERE tag_variable IN ({', '.join(['%s'] * len(RELEVANT_TAGS))})
        AND fecha_lote >= DATE_SUB(NOW(), INTERVAL %s HOUR)
        ORDER BY fecha_lote ASC;
        """
        
        params = RELEVANT_TAGS + [HOURS_TO_LOAD]
        cursor.execute(query, params)
        raw_data = cursor.fetchall()

        cursor.close()
        conexion.close()
        
        # Procesamiento: Agrupar por tag para un consumo fácil en JavaScript
        historical_data = {}
        for row in raw_data:
            tag = row['tag_variable']
            value = float(row['promedio_valor']) if row['promedio_valor'] is not None else None
            timestamp_ms = int(row['timestamp_ms'])
            
            if tag not in historical_data:
                historical_data[tag] = []
            
            if value is not None:
                # ECharts necesita el formato [timestamp_ms, valor]
                historical_data[tag].append([timestamp_ms, value])
                
        return jsonify(historical_data)

    except Exception as e:
        print(f"⚠️ Error al consultar histórico de tendencias: {e}")
        # Asegurar que se devuelve un objeto JSON vacío en caso de error
        return jsonify({}), 500


if __name__ == '__main__':
    # Preparación de esquema de usuarios
    ensure_users_table()
    # Semilla de usuarios de prueba (solo si no existen) en modo debug
    if app.debug:
        # Crea usuarios si faltan
        for u, r in [('admin','admin'), ('operador','operador'), ('invitado','invitado')]:
            try:
                if not get_user_by_username(u):
                    create_user(u, u, r)
            except Exception:
                pass
    # Usamos wait_for_host=False para que funcione con tu XAMPP local.
    # El puerto 5000 es el estándar de Flask.
    print("\n--- INICIANDO SERVIDOR FLASK/SOCKETIO ---")
    # Iniciar tarea de fondo (polling + PID + alarmas)
    start_background_loop_once()
    socketio.run(app, host='0.0.0.0', port=8080, debug=True, allow_unsafe_werkzeug=True )
