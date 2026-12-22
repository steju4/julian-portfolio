# Deployment

Auf dem Homeserver:

```bash
git pull
docker compose up -d --build
docker compose ps
```

Prüfen:

```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/api/github/contributions
docker compose logs --tail 50
```

Docker Compose startet automatisch den internen GitHub-Beitragsdienst. Der
Endpunkt liefert die Beitragssumme (`total`) und den Abrufzeitpunkt (`stand`)
als JSON. Ein GitHub-Token oder zusätzlicher veröffentlichter Port ist nicht nötig.
Der Dienst benötigt ausgehenden HTTPS-Zugriff auf `github.com`.
