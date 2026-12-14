# Putting CampusDhabba online

You need a host that runs Node or Docker, gives HTTPS, and has a **disk that survives restarts**.
Free plans often have no such disk, and then every restart erases all accounts.

## Example: Render (a paid instance is needed for the disk)
1. Put this folder in a private GitHub repository.
2. On render.com choose New, then Web Service, and pick the repository. It uses the `Dockerfile`.
3. Add a disk with mount path `/data`.
4. Add environment variables: `ADMIN_PHONE`, `ADMIN_PASSWORD`, `INVITE_CODE`.
5. Set the health check path to `/healthz`, then deploy.
6. Open the https address it gives you and log in as admin.

Menus on hosting sites change, so follow their current guide if a step looks different.
Run only one copy of the server, because the database is a single file.
