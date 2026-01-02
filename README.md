# SIOP 1.1 – Sistema de Monitoreo y Alarmas en Tiempo Real

Este proyecto es una solución integral para el monitoreo industrial en tiempo real. Combina un backend robusto en Flask, comunicación en tiempo real con Socket.IO, persistencia de datos en MySQL y una interfaz de usuario moderna y reactiva.

## 📋 Descripción General

SIOP 1.1 permite visualizar variables de proceso (como presión, temperatura, flujo) en tiempo real, gestionar alarmas configurables y controlar procesos mediante lazos PID. El sistema está diseñado para ser modular, separando la adquisición de datos (simulada o real), el almacenamiento, el procesamiento y la visualización.

### Componentes Principales

1.  **Simulador Modbus (`comunicacion-modbus-fastrolando.py`)**:
    *   Simula la lectura de sensores industriales (Modbus).
    *   Genera datos aleatorios dentro de rangos definidos.
    *   Calcula promedios por lote y los escribe en la base de datos MySQL.
    *   Actúa como la fuente de verdad de los datos del proceso.

2.  **Base de Datos (MySQL)**:
    *   Almacena la configuración actual de las variables (`configuracion_actual`).
    *   Guarda el histórico de valores agregados (`valores_agregados`).
    *   Gestiona la configuración y el registro de eventos de alarmas (`Tabla_Configuracion_Alarmas`, `Tabla_Registro_Alarmas`).

3.  **Backend (Flask + Socket.IO)**:
    *   Expone una API REST para la configuración y consulta de datos.
    *   Mantiene una conexión WebSocket (Socket.IO) con el frontend para enviar actualizaciones en tiempo real (push).
    *   Ejecuta tareas en segundo plano para monitorear alarmas y ejecutar la lógica de control PID.

4.  **Frontend (HTML/JS + Vue SPA)**:
    *   **Dashboard**: Vista principal con medidores (gauges) y gráficas de tendencia en tiempo real.
    *   **SPA (Single Page Application)**: Módulo embebido en Vue.js para la gestión avanzada (configuración de alarmas, logs, control PID).

---

## 🚀 Cómo Funciona el Proyecto

El flujo de datos es continuo y cíclico:

1.  **Generación de Datos**:
    *   El script `comunicacion-modbus-fastrolando.py` se ejecuta independientemente.
    *   Lee (simula) variables cada 0.5 segundos.
    *   Cada 5 muestras, calcula un promedio y lo inserta en la tabla `configuracion_actual` (valor instantáneo) y `valores_agregados` (histórico).

2.  **Detección y Procesamiento**:
    *   El backend (`app.py`) tiene un hilo en segundo plano (`background_data_fetch`) que consulta la base de datos cada segundo.
    *   Lee los nuevos valores de `configuracion_actual`.
    *   **Evalúa Alarmas**: Compara los valores con los límites configurados (HH, H, L, LL). Si se detecta una alarma, se registra en la base de datos y se notifica al cliente.
    *   **Control PID**: Si hay controladores activos, calcula la salida necesaria basada en el Setpoint y la Variable de Proceso (PV), y escribe la acción de control.

3.  **Visualización en Tiempo Real**:
    *   El backend emite eventos `update_data` a través de Socket.IO.
    *   El navegador recibe estos eventos y actualiza instantáneamente:
        *   La aguja de los medidores (Gauges).
        *   La gráfica de tendencias (ECharts/amCharts).
        *   Las tablas de alarmas y estado.

---

## 📂 Estructura del Proyecto

```
SIOP_1_1/
├── backend-flask/
│   ├── app.py                 # Servidor principal Flask y lógica de backend
│   ├── requirements.txt       # Dependencias de Python
│   ├── templates/
│   │   └── index.html         # Plantilla HTML principal
│   └── static/
│       ├── output.css         # Estilos compilados (Tailwind)
│       ├── scripts/           # Scripts del Dashboard (Socket.IO, Gráficas)
│       │   ├── socket.js
│       │   ├── dashboard_echarts.js
│       │   ├── gauge_temperatura.js
│       │   └── ...
│       └── js/                # Scripts de la SPA (Vue.js)
│           └── spa.js
├── comunicacion-modbus-fastrolando.py  # Simulador de adquisición de datos Modbus
├── vendor/                    # Archivos para instalación offline (wheels)
└── README.md                  # Documentación del proyecto
```

---

## 🛠️ Instalación y Configuración

### Requisitos Previos
*   **Python 3.10+**
*   **MySQL Server** (local o remoto)
*   **Navegador Web** moderno

### 1. Configuración de la Base de Datos
Asegúrate de tener una base de datos llamada `siop` en MySQL. El sistema espera las siguientes credenciales por defecto (ajustables en `app.py` y el script modbus):
*   **Host**: `localhost`
*   **User**: `root`
*   **Password**: `` (vacío) o tu contraseña
*   **Database**: `siop`

Las tablas necesarias (`configuracion_actual`, `valores_agregados`, `Tabla_Configuracion_Alarmas`, etc.) deben existir. Si no tienes el script SQL de creación, el sistema intentará operar con las tablas existentes.

### 2. Instalación del Backend
1.  Navega a la carpeta `backend-flask`:
    ```bash
    cd backend-flask
    ```
2.  Crea un entorno virtual (recomendado):
    ```bash
    python -m venv .venv
    .venv\Scripts\activate
    ```
3.  Instala las dependencias:
    ```bash
    pip install -r requirements.txt
    ```
    *(Para instalación offline, usa los wheels en la carpeta `vendor` si están disponibles)*.

### 3. Ejecución

Necesitarás dos terminales abiertas:

**Terminal 1: Backend**
```bash
cd backend-flask
.venv\Scripts\activate
python app.py
```
*El servidor iniciará en `http://127.0.0.1:5000`*

**Terminal 2: Simulador de Datos**
```bash
# Desde la raíz del proyecto
python comunicacion-modbus-fastrolando.py
```
*Verás logs indicando la captura y escritura de datos en la BD.*

---

## 🖥️ Uso de la Interfaz

Abre tu navegador en `http://127.0.0.1:5000`.

### Dashboard Principal
*   **Gráfica de Tendencias**: Muestra la evolución de las variables en tiempo real.
*   **Medidores (Gauges)**: Visualización analógica de variables críticas (ej. Temperatura).

### Menú SPA (Barra Lateral/Navegación)
*   **Home**: Vista general.
*   **Alarm Config**: Permite establecer los límites de alarma (Alto, Muy Alto, Bajo, Muy Bajo) para cada variable.
*   **Alarm Log**: Historial de todas las alarmas activadas y su estado.
*   **PID Control**: Interfaz para ajustar los parámetros del controlador PID (Kp, Ki, Kd, Setpoint) y ver la respuesta del sistema.

---

## 🔌 API Reference

El backend expone varios endpoints útiles para integración:

*   `GET /api/latest`: Obtiene los últimos valores de todas las variables.
*   `GET /api/tags`: Lista todas las variables disponibles.
*   `GET /api/alarm_log`: Obtiene el historial de alarmas.
*   `POST /api/manual/output`: Fuerza un valor de salida manual (para control).
*   `POST /api/pid/update`: Actualiza los parámetros de un lazo PID.

---

## ⚠️ Solución de Problemas (Troubleshooting)

*   **No se ven datos en la gráfica**:
    *   Verifica que `comunicacion-modbus-fastrolando.py` esté corriendo y no muestre errores de conexión a la BD.
    *   Revisa la consola del navegador (F12) para errores de conexión con Socket.IO.

*   **Error de conexión a MySQL**:
    *   Verifica las credenciales en `app.py` (línea ~25) y en `comunicacion-modbus-fastrolando.py` (línea ~8).
    *   Asegúrate de que el servicio MySQL esté iniciado.

*   **La interfaz se ve desordenada**:
    *   Asegúrate de que los archivos estáticos (CSS/JS) se estén cargando correctamente. Si estás offline, verifica que no haya dependencias de CDNs externos bloqueadas.

---

## 📝 Notas de Desarrollo

*   **Modo Offline**: El proyecto está preparado para funcionar en entornos sin internet si se configuran correctamente las librerías en `vendor`.
*   **Personalización**: Puedes agregar nuevas variables modificando la lista `VARIABLES_LOTE` en el script de python y asegurándote de que existan en la base de datos.
