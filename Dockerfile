FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 APP_ENV=production PORT=5000
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./
COPY agents ./agents
COPY frontend ./frontend
USER 10001
EXPOSE 5000
CMD ["sh", "-c", "exec waitress-serve --listen=0.0.0.0:$PORT app:app"]
