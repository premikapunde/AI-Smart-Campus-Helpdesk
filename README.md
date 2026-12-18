# CampusCare — Smart Campus Helpdesk

A beginner-friendly React and Express foundation for a student campus helpdesk.

## Requirements

- Node.js 22.13 or newer (the project uses Node's built-in SQLite support)
- npm (included with Node.js)

## Install dependencies

From this project folder, install each package set once:

```bash
npm install
npm install --prefix server
npm install --prefix client
```

## Run the app

Start both development servers together:

```bash
npm run dev
```

- React website: http://127.0.0.1:5173
- Express API: http://127.0.0.1:4000
- API health check: http://127.0.0.1:4000/api/health

To run only one side, use `npm run dev:client` or `npm run dev:server`.
Press `Ctrl+C` in the terminal to stop the servers.

To start both servers temporarily and check that the website and API answer HTTP requests, run:

```bash
npm run test:servers
```

This check prints an HTTP result for each address and then stops the temporary servers.

## Build the website

```bash
npm run build
```

## Stage 2: Student accounts

The React page now lets a student register, sign in, view a protected profile, and sign out. The Express API checks the inputs and stores account and session data in SQLite.

- SQLite database file: `server/data/campus-helpdesk.sqlite` (created automatically when the server starts)
- Account routes: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, and `POST /api/auth/logout`
- Protected sample profile: `GET /api/student/profile`
- Passwords are stored as password hashes; the browser receives an HTTP-only session cookie.

Run the app with `npm run dev`, then use the account form on the homepage. The frontend sends `/api` requests through the Vite development proxy to Express.

## Check Stage 2

Run the backend tests:

```bash
npm test --prefix server
```

Check the frontend code and production build:

```bash
npm run lint --prefix client
npm run build
```

Tests use temporary databases and do not add a sample student, admin, or complaint to your normal database.

## Student complaints

Signed-in students can submit a titled complaint with a category and description. CampusCare creates a unique `CC-` ticket ID and starts its status as `submitted`. Students can see their own tickets in “My complaints” or enter a ticket ID to refresh its status. Complaint routes require a valid student session and only return records owned by that student. Admins can securely change ticket status in the separate admin dashboard; students see the updated status on their tickets.

## Admin dashboard

The separate admin sign-in page is at `/admin/login`. There is no public admin registration route and no default password. Admin accounts are created manually from the server terminal:

1. Stop the backend server with `Ctrl+C` so its SQLite database connection is closed.
2. Open a terminal in the `server` folder.
3. Run `node create-admin.js`.
4. Enter the admin name and email. Type a password of at least 12 characters twice. Password entry is hidden in the terminal.
5. Restart the backend, then open `/admin/login` in the app.

The setup command stores only a scrypt password hash in the existing SQLite database. It adds admin tables without resetting student accounts or complaints. Admin API routes require a separate admin session; student sessions cannot access them. The dashboard includes statistics, a searchable student list, complaint list, and complaint status controls. Status changes are recorded in an audit history.

## Free AI chat demo

The “AI that understands” feature card opens CampusCare chat in free demo mode. It uses predefined Hindi and English answers for common campus topics such as library hours, admission, fees, hostels, exams, scholarships, college information, Wi-Fi, student ID cards, and complaints. These are examples, not live AI answers or official campus policies. Unknown questions receive a clear message that no sample is available. The backend does not call an external AI provider, whether or not `OPENAI_API_KEY` or `OPENAI_MODEL` exists in a local environment file, so the demo makes no paid AI calls.

The chat keeps messages in the browser only; it does not save them in SQLite. Complaint tickets are handled separately by the signed-in complaint tracking page.
