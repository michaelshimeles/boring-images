# Boring Images

A small, self-hosted Cloudflare Worker uploader. Upload access is protected by a private key, while every successful upload returns a public, shareable R2 URL.

## Set up your own

You need Node.js, a Cloudflare account with R2 enabled, and Wrangler authenticated to that account.

1. Install the dependencies and authenticate with Cloudflare:

   ```sh
   npm install
   npx wrangler login
   ```

2. Create an R2 bucket and enable its public URL:

   ```sh
   npx wrangler r2 bucket create YOUR_BUCKET_NAME
   npx wrangler r2 bucket dev-url enable YOUR_BUCKET_NAME
   npx wrangler r2 bucket dev-url get YOUR_BUCKET_NAME
   ```

3. Edit `wrangler.jsonc` and replace these placeholders:

   - `your-r2-uploader` with a unique Worker name.
   - `your-r2-bucket` with the bucket name from step 2.
   - `https://YOUR_PUBLIC_BUCKET_ID.r2.dev` with the public URL returned in step 2.

4. Validate and deploy the app:

   ```sh
   npm run check
   npm run deploy
   ```

5. Create a strong private upload key. Wrangler prompts for the value and stores it as an encrypted Worker secret:

   ```sh
   npx wrangler secret put UPLOAD_PASSWORD
   ```

Open the Worker URL printed by the deploy command, enter your upload key, and drop a file. The app remembers the key in that browser's local storage until **Lock uploader** is selected.

## Security

- Never add the value of `UPLOAD_PASSWORD` to this repository or to `wrangler.jsonc`.
- Anyone with an uploaded file's R2 URL can view that file. This is intentional.
- The public bucket hostname, Worker name, and R2 bucket name are configuration, not credentials.
- Uploaded objects receive unique keys under `uploads/YYYY/MM/`, so equal filenames do not overwrite one another.

## Development

```sh
npm install
npm run dev
npm test
npm run check
```

To deploy code changes, run `npm run deploy`. To rotate the private upload key, run:

```sh
npx wrangler secret put UPLOAD_PASSWORD
```
