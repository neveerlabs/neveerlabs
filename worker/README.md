# Neverlabs release download Worker

This Worker serves private objects from the `neverlabs-releases` B2 bucket through
`/release/<key>`.

Set the required secrets (the values are read from the deployment environment, not committed):

```sh
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APP_KEY
npx wrangler secret put B2_BUCKET_NAME
npx wrangler secret put B2_ENDPOINT
```

Deploy from the repository root:

```sh
npx wrangler deploy --config worker/wrangler.toml
```

After deployment, record the generated `https://<worker-name>.<subdomain>.workers.dev` URL.
