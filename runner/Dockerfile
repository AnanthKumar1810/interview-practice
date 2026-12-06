FROM python:3.13-alpine
WORKDIR /runner
COPY entry.py /runner/entry.py
USER 65534:65534
ENTRYPOINT ["python", "-I", "/runner/entry.py"]
