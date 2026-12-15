FROM python:3.11-slim-bookworm
WORKDIR /srv/recognition
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py recognition.py fields.py layout.py ./
RUN python -c "from recognition import engine; engine()"
EXPOSE 8100
CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8100"]
