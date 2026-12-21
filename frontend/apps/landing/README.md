# GazeCore public website

Vercel builds this folder from the main branch. The homepage, journal and downloads stay on the public site.

Set `GAZECORE_APP_URL` in the Vercel project to the web application origin, for example `https://gaze-core.nodehq.in`. This is the default. Use the tracker domain without an API path, dashboard path or credentials. Redeploy the landing project after changing the value. The dashboard, sign-in, verification and trial links redirect to this origin.

Run `bun install --frozen-lockfile` in `frontend`, then `bun run --cwd apps/landing build`.
