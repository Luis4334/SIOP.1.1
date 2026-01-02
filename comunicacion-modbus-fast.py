import time
from datetime import datetime
from pymodbus.client import ModbusSerialClient
from pymodbus.payload import BinaryPayloadDecoder
from pymodbus.constants import Endian
from pymodbus.exceptions import ModbusIOException
import mysql.connector

registros_modbus = {
    "Presión diferencial": 8414,
    "Temperatura del proceso": 8416,
    "Flujo volumétrico": 8418,
    "Densidad del fluido": 8420,
    "DP Polling Run Time": 8400,
}

def conectar_mysql():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="",
        database="modbus_data"
    )

def modbus_rtu_client():
    client = ModbusSerialClient(
        port='COM6',
        baudrate=9600,
        timeout=3,
        stopbits=1,
        bytesize=8,
        parity='N'
    )

    if not client.connect():
        raise ConnectionError("No se pudo conectar al dispositivo Modbus")

    print("✅ Conexión Modbus establecida. Presiona Ctrl+C para detener.")

    try:
        while True:
            timestamp = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
            conexion = conectar_mysql()
            cursor = conexion.cursor()

            for nombre, direccion in registros_modbus.items():
                response = client.read_holding_registers(address=direccion, count=2)
                if not response or response.isError():
                    print(f"⚠️ [{timestamp}] No se pudo leer {nombre} (dir {direccion})")
                    continue

                decoder = BinaryPayloadDecoder.fromRegisters(
                    response.registers,
                    byteorder=Endian.BIG,
                    wordorder=Endian.BIG
                )
                float_value = decoder.decode_32bit_float()

                if isinstance(float_value, (float, int)):
                    print(f"📊 [{timestamp}] {nombre} ({direccion}): {float_value:.3f}")
                    query = "INSERT INTO registros (nombre, direccion, valor, fecha_hora) VALUES (%s, %s, %s, %s)"
                    cursor.execute(query, (nombre, direccion, float_value, timestamp))
                    conexion.commit()
                else:
                    print(f"⚠️ [{timestamp}] Valor inválido para {nombre}")

            cursor.close()
            conexion.close()
            print("⏱️ Esperando 5 segundos...\n")
            time.sleep(3)

    except KeyboardInterrupt:
        print("\n🛑 Ejecución interrumpida por el usuario.")
    except ModbusIOException as e:
        print(f"⚠️ Error Modbus: {e}")
    except Exception as e:
        print(f"⚠️ Error inesperado: {e}")
    finally:
        client.close()
        print("🔌 Conexión Modbus cerrada correctamente.")

if __name__ == "__main__":
    modbus_rtu_client()