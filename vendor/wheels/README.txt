Coloca aquí los wheels (.whl) descargados con:

  pip download -r backend-flask/requirements.txt -d vendor/wheels

En la máquina offline instala con:

  cd backend-flask
  .venv\Scripts\activate
  pip install --no-index --find-links ..\vendor\wheels -r requirements.txt
