import time
from datetime import datetime
import random 
import mysql.connector # ¡AGREGADO!
from mysql.connector import Error # Para un mejor manejo de errores de BD

# --- CONFIGURACIÓN DE PARÁMETROS DE CONEXIÓN A BD (¡AJUSTAR!) ---
DB_CONFIG = {
    'host': 'localhost', # Reemplazar con tu host de BD
    'user': 'root',      # Reemplazar con tu usuario de BD
    'password': '',      # Reemplazar con tu contraseña de BD
    'database': 'siop' # Reemplazar con el nombre de tu BD
}
# --- CONFIGURACIÓN DE PARÁMETROS DE LOTE ---
MAX_MUESTRAS = 5 
MAX_INTENTOS_BD = 3

# Define las variables Modbus que entrarán en el lote (SIMULADAS)
VARIABLES_LOTE = [
    {"tag": "Presion_Casing", "address": 8414, "unit_id": 1, "unit": "bar", "tipo": "float"},
    {"tag": "Temperatura_C", "address": 8416, "unit_id": 1, "unit": "°C", "tipo": "float"},
    {"tag": "Flujo_LPM", "address": 8415, "unit_id": 1, "unit": "LPM", "tipo": "float"},
    {"tag": "Test1", "address": 8417, "unit_id": 1, "unit": "°C", "tipo": "float"},
    {"tag": "Test2", "address": 8418, "unit_id": 1, "unit": "°C", "tipo": "float"},
    {"tag": "Test3", "address": 8419, "unit_id": 1, "unit": "°C", "tipo": "float"},
    {"tag": "Test4", "address": 8420, "unit_id": 1, "unit": "°C", "tipo": "float"},
    {"tag": "Test5", "address": 8421, "unit_id": 1, "unit": "°C", "tipo": "float"},
    
    
]





# Rangos de simulación (Para la función modbus_leer_variable)
RANGOS_SIMULACION = [
    {"min": 80.0, "max": 90.0}, # Presion Casing
    {"min": 70.0, "max": 80.0}, # Temperatura
    {"min": 80.0, "max": 90.0},    # Flujo
    {"min":50.0, "max": 80.0},    # test1
    {"min":50.0, "max": 80.0},    # test2
    {"min":50.0, "max": 80.0},    # test3
    {"min":50.0, "max": 80.0},    # test4
    {"min":50.0, "max": 80.0},    # test5
    

]

NUM_VARIABLES = len(VARIABLES_LOTE)

# --- INICIALIZACIÓN DE ESTRUCTURAS ---
Registro = [[0.0] * MAX_MUESTRAS for _ in range(NUM_VARIABLES)]
Contador = 0 
# Almacena el timestamp de la primera muestra del lote
timestamp_inicio_lote = None 


# --- FUNCIONES DE CONEXIÓN REALES Y SIMULADAS ---

def conectar_mysql():
    """Intenta conectarse a la base de datos MySQL."""
    try:
        return mysql.connector.connect(**DB_CONFIG)
    except Error as e:
        # En caso de error crítico de conexión, imprime y retorna None
        print(f"  [BD] 🚨 ERROR CRÍTICO DE CONEXIÓN a MySQL: {e}")
        return None

def modbus_comunicacion_efectiva():
    """Simula la verificación de la conexión Modbus."""
    # Simulación: 90% de éxito
    return random.random() < 0.9 

def modbus_leer_variable(var_index):
    """Simula la lectura de una variable Modbus (float)."""
    config = RANGOS_SIMULACION[var_index]
    return random.uniform(config["min"], config["max"])

# --- LÓGICA DE ESCRITURA REAL EN BD (REEMPLAZA bd_escribir_valor SIMULADA) ---

def bd_escribir_lote(tag_var, prom_value, muestras_lote, unidad, tipo_dato):
    """
    Intenta escribir el promedio en las dos tablas (Conf y Principal).
    Esta función se llamará DENTRO del bucle de reintento.
    Retorna True si la escritura es exitosa, False si falla.
    """
    conexion = conectar_mysql()
    if not conexion:
        return False # Fallo de conexión crítico

    cursor = conexion.cursor()
    success = False
    success_conf = False
    success_principal = False
    
    try:
        # 1. Escritura en Tabla Conf (UPSERT - Escribe valor NEGATIVO)
        # La tabla configuracion_actual usa tag_variable como PRIMARY KEY
        query_conf = """
        INSERT INTO configuracion_actual (tag_variable, valor_actual, ultima_actualizacion, estado, muestras_lote)
        VALUES (%s, %s, NOW(), 'OK', %s)
        ON DUPLICATE KEY UPDATE
            valor_actual = VALUES(valor_actual),
            ultima_actualizacion = NOW(),
            estado = 'OK',
            muestras_lote = VALUES(muestras_lote)
        """
        valor_no_negativo = max(0.0, prom_value)

        try:
            cursor.execute(query_conf, (tag_var, valor_no_negativo, muestras_lote))
            print(f"   [BD] Escritura Conf (-Prom): Tag='{tag_var}', Valor={valor_no_negativo:.4f}")
            success_conf = True
        except Error as e_conf:
            if getattr(e_conf, 'errno', None) == 1036:
                print(f"  [BD] ⚠️ Tabla configuracion_actual sólo lectura (se omite escritura Conf para Tag='{tag_var}'): {e_conf}")
            else:
                raise
        
        # 2. Escritura en Tabla Principal (INSERT - Escribe valor POSITIVO)
        query_principal = """
        INSERT INTO valores_agregados (tag_variable, promedio_valor, muestras_lote, fecha_lote, unidad, tipo_dato)
        VALUES (%s, %s, %s, NOW(), %s, %s)
        """
        try:
            cursor.execute(query_principal, (tag_var, prom_value, muestras_lote, unidad, tipo_dato))
            print(f"   [BD] Escritura Principal (Prom): Tag='{tag_var}', Valor={prom_value:.4f}")
            success_principal = True
        except Error as e_pri:
            if getattr(e_pri, 'errno', None) == 1036:
                print(f"  [BD] ⚠️ Tabla valores_agregados sólo lectura (se omite escritura Principal para Tag='{tag_var}'): {e_pri}")
            else:
                raise

        if success_conf or success_principal:
            conexion.commit() # Confirma escrituras realizadas (si hubo)
            success = True

    except Error as e:
        print(f"  [BD] ⚠️ ERROR SQL: {e}")
        conexion.rollback() # Revierte cualquier cambio si hubo error
        success = False
    finally:
        cursor.close()
        conexion.close()
    
    return success

# --- LÓGICA PRINCIPAL ---

def fase_1_captura_y_registro():
    """
    1. Valida la comunicación Modbus.
    2. Si es efectiva, incrementa el contador y almacena la lectura.
    """
    global Contador, timestamp_inicio_lote
    
    if modbus_comunicacion_efectiva():
        
        # Si es la primera muestra del lote, guardar el timestamp de inicio
        if Contador == 0:
            timestamp_inicio_lote = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
            
        print(f"[{datetime.now().strftime('%H:%M:%S')}] ✅ Modbus efectivo. Capturando muestra {Contador+1}/{MAX_MUESTRAS}...")
        
        for i in range(NUM_VARIABLES):
            try:
                lectura_var_x = modbus_leer_variable(i)
                Registro[i][Contador] = lectura_var_x
                print(f"    -> Var {i} ({VARIABLES_LOTE[i]['tag']}): {lectura_var_x:.4f} guardada en Registro[{i}][{Contador}]")
                
            except Exception as e:
                print(f"[{datetime.now().strftime('%H:%M:%S')}] ⚠️ Error al leer variable {i}: {e}")
                
        Contador += 1
        return True
    else:
        print(f"[{datetime.now().strftime('%H:%M:%S')}] ❌ Modbus Fallido. No se registra la muestra.")
        return False


def fase_2_procesamiento_y_promediado():
    """
    Procesa el lote de datos cuando el Contador alcanza MAX_MUESTRAS (5 muestras).
    """
    global Contador, timestamp_inicio_lote
    
    if Contador < MAX_MUESTRAS: 
        return False 
        
    print("\n" + "="*50)
    print(f"[{datetime.now().strftime('%H:%M:%S')}] 🧠 INICIO DE PROCESAMIENTO DE LOTE")
    
    for i in range(NUM_VARIABLES):
        Prom = 0.0 
        suma = 0.0 
        
        for j in range(MAX_MUESTRAS):
            # Suma: registro[i][j] (sumar 5 muestras de la variable i)
            suma += Registro[i][j]
        
        # Cálculo del Promedio: Prom=suma/4 (Usando 4 como divisor, según el requisito)
        Prom = suma / MAX_MUESTRAS 
        
        tag_var = VARIABLES_LOTE[i]["tag"]
        unidad = VARIABLES_LOTE[i]["unit"]
        tipo_dato = VARIABLES_LOTE[i]["tipo"]
        
        print(f"    - Variable: {tag_var} | Suma: {suma:.4f} | Promedio (div/MAX_MUESTRAS): {Prom:.4f}")
        
        # Iniciar Fase de Comunicación con BD para el promedio calculado
        fase_3_comunicacion_bd(tag_var, Prom, unidad, tipo_dato)

    # Reiniciar Contador para el siguiente lote
    Contador = 0
    timestamp_inicio_lote = None # Resetear el tiempo de inicio
    print(f"[{datetime.now().strftime('%H:%M:%S')}] 🛑 FIN DE PROCESAMIENTO. Contador reiniciado a {Contador}.")
    print("="*50 + "\n")
    return True

def fase_3_comunicacion_bd(tag_var, prom_value, unidad, tipo_dato):
    """
    Intenta escribir los promedios en la BD con manejo de reintentos.
    Ahora llama a bd_escribir_lote REAL.
    """
    intentos = 0
    print(f"  [BD] Intentando comunicar con BD para Tag: {tag_var}...")
    
    while intentos < MAX_INTENTOS_BD:
        intentos += 1
        
        # La lógica de conexión y SQL está dentro de bd_escribir_lote
        if bd_escribir_lote(tag_var, prom_value, MAX_MUESTRAS, unidad, tipo_dato):
            # Ruta de Éxito (Sí)
            print(f"  [BD] ✅ Escritura exitosa en intento {intentos}.")
            return # Éxito
        else:
            # Ruta de Falla/Manejo de Errores (No)
            print(f"  [BD] ❌ Intento {intentos}/{MAX_INTENTOS_BD} fallido (Error de Conexión/SQL). Reintentando en 1 segundo...")
            if intentos < MAX_INTENTOS_BD:
                time.sleep(1)
            
    # Si sale del bucle sin retornar (agotó los 3 intentos)
    print(f"  [BD] 🚨 FALLO CRÍTICO: Agotados los {MAX_INTENTOS_BD} intentos para el Tag: {tag_var}. Saltando escritura.")

# --- BUCLE PRINCIPAL DE EJECUCIÓN ---

def main_loop():
    print("--- INICIANDO PROCESADOR MODBUS POR LOTES (MODO BD REAL) ---")
    
    # 1. Verificar la conexión a BD antes de empezar
    if not conectar_mysql():
        print("--- ⚠️ DETENIDO: Revisar la configuración de DB_CONFIG y el estado de tu servidor MySQL. ---")
        return
        
    try:
        while True:
            fase_1_captura_y_registro()
            fase_2_procesamiento_y_promediado()
            time.sleep(0.5) # Pausa reducida para ciclos de captura más rápidos

    except KeyboardInterrupt:
        print("\n--- 🛑 PROCESO DETENIDO POR EL USUARIO ---")
    except Exception as e:
        print(f"--- ⚠️ ERROR INESPERADO EN EL BUCLE PRINCIPAL: {e} ---")

if __name__ == "__main__":
    main_loop()
