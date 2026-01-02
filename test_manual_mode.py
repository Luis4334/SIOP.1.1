import mysql.connector
import time

DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "",
    "database": "siop"
}

print("=== TEST: Verificando persistencia de AO-01 en modo MANUAL ===")

# 1. Establecer modo MANUAL
print("\n1. Cambiando a modo MANUAL...")
import json
with open('backend-flask/server_state.json', 'w') as f:
    json.dump({'CONTROL_MODE': 'MANUAL'}, f)
print("   ✓ Modo guardado en server_state.json")

# 2. Establecer AO-01 a 20.0
print("\n2. Estableciendo AO-01 = 20.0 en la BD...")
conn = mysql.connector.connect(**DB_CONFIG)
cursor = conn.cursor()
cursor.execute("UPDATE configuracion_actual SET valor_actual=20.0 WHERE tag_variable='AO-01'")
conn.commit()
cursor.close()
conn.close()
print("   ✓ AO-01 actualizado a 20.0")

# 3. Esperar 10 segundos
print("\n3. Esperando 10 segundos para ver si el PID lo sobrescribe...")
for i in range(10, 0, -1):
    print(f"   {i}...", end='\r')
    time.sleep(1)

# 4. Verificar el valor
print("\n\n4. Verificando valor actual de AO-01...")
conn = mysql.connector.connect(**DB_CONFIG)
cursor = conn.cursor()
cursor.execute("SELECT valor_actual FROM configuracion_actual WHERE tag_variable='AO-01'")
row = cursor.fetchone()
cursor.close()
conn.close()

if row:
    valor = float(row[0])
    print(f"   Valor actual: {valor}")
    if abs(valor - 20.0) < 0.1:
        print("   ✅ ÉXITO: El valor se mantuvo en 20.0")
    else:
        print(f"   ❌ FALLO: El valor cambió a {valor}")
else:
    print("   ❌ ERROR: No se encontró AO-01 en la BD")
