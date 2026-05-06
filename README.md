<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your app

This contains everything you need to run your app locally.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local` and fill values
3. Run the app:
   `npm run dev`

## Deploy to Vercel

1. Push this project to a GitHub repository.
2. Import the repo into Vercel.
3. Set project environment variables in Vercel:
   `VITE_GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HUNTER_API_KEY`, `PROSPEO_API_KEY`, `APP_URL`
4. Set `APP_URL` to your deployed Vercel URL (for example `https://your-project.vercel.app`).
5. Redeploy after setting environment variables.
# cold_mail
