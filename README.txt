MY STORIES — VERCEL VERSION
===========================

DEPLOY (about 10 minutes)
1. Put this folder in a GitHub repository (upload all files, keep the folders).
2. On vercel.com: Add New > Project > import that repository > Deploy.
   (Leave all build settings as they are.)
3. Add the database:
   Project > Storage tab > Create / Browse Marketplace > "Upstash" > Redis
   (free plan is fine) > connect it to this project. Vercel adds the
   database keys for you.
4. Set your password:
   Project > Settings > Environment Variables > add
       ADMIN_PASSWORD   =   (your secret password, long is better)
   Optional: SESSION_SECRET = (any random text)
5. Deployments tab > the latest one > ... > Redeploy
   (needed so the new database and password are picked up).
6. Visit:
       https://YOUR-PROJECT.vercel.app/        main page for readers
       https://YOUR-PROJECT.vercel.app/admin   your private page

TO CHANGE YOUR PASSWORD later: edit ADMIN_PASSWORD and redeploy.
Everyone logged in is signed out when you do.

TEST ON YOUR COMPUTER (optional)
   npm install
   ADMIN_PASSWORD="test" npm run dev     (Windows PowerShell: $env:ADMIN_PASSWORD="test"; npm run dev)
   Open http://localhost:3000/admin  (saves to data/dev-db.json)

NOTES
- Word (.docx) and PDF files are read inside your browser, then you check the text and save.
- Covers are shrunk automatically (max 600x900) so pages load fast.
- Everything is stored in your Upstash database, not on Vercel's disk.
