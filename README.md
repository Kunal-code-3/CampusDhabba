# CampusDhabba

Home tiffin from day scholars, for hostellers.

## Run it on your computer (VS Code terminal)
Needs Node.js 22.13 or newer. Nothing else to install.

You need an admin account to approve students. Pick your own 10 digit number and a password of 10 or more characters.

Windows PowerShell:

    $env:ADMIN_PHONE="9876543210"; $env:ADMIN_PASSWORD="choose-a-long-password"; node server.js

Mac or Linux:

    ADMIN_PHONE=9876543210 ADMIN_PASSWORD=choose-a-long-password node server.js

Open http://localhost:3000. Log in with the admin number to approve students.
Test with a normal window and private windows for the other accounts.

Optional: also set `INVITE_CODE` so only people with the code can sign up.

## Put it online
See [HOSTING.md](HOSTING.md). Before real students use it, finish [LAUNCH.md](LAUNCH.md).

## Data and backups
`campusdhabba.db` holds everything. A copy goes into `backups/` at start and every 6 hours (14 kept).
These copies sit on the same disk, so download one to your own computer every week.
To restore: stop the server, delete the `.db`, `.db-wal` and `.db-shm` files, copy a backup over `campusdhabba.db`, start again.

`npm test` checks the important rules.
