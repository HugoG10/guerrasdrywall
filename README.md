# Guerras Drywall Inc

Public marketing site plus a private estimates and invoicing office for **Guerras Drywall Inc.**

The public pages stay the static site already live at [https://guerrasdrywall.com](https://guerrasdrywall.com). The office app lives in `server/` and is not running on that domain until you choose to host it.

## Public site

| File | Purpose |
| --- | --- |
| `index.html` | Home, services, and calls to action |
| `about.html` | Company story and project video |
| `projects.html` | Photo gallery |
| `contact.html` | Estimate request form |
| `styles/style.css` | Site styles |
| `js/main.js` | Gallery and contact-form helpers |

The contact form posts to [Formspree](https://formspree.io/). After a successful submit, visitors return to `contact.html?sent=1`.

Preview the public pages by themselves:

```bash
python3 -m http.server 8765
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765).

GitHub Pages serves `master` at the domain in `CNAME`. That host cannot run the office app. Do not change `CNAME` until the Node app is deployed somewhere else and you have decided to point the domain at it.

## Office app

Node.js 20+ and PostgreSQL 16. The office is server-rendered HTML at `/admin`. Customers open a single document at `/d/<token>` and do not create accounts.

Money is stored as integer cents. Totals, tax, and balances are calculated on the server. Issued invoices and estimates are voided or archived, not deleted. Customer and price details are copied onto each document, so later edits do not rewrite history.

### What it costs

| Piece | Cost |
| --- | --- |
| This source code | Yours. No invoicing subscription. |
| Domain `guerrasdrywall.com` | Already registered. |
| GitHub Pages | Free. Public site only. |
| PostgreSQL | Free locally with Docker. A small host such as a $4–6/month VPS, or Neon’s free tier, is enough to start. |
| Node host | The same VPS, or a host that runs a Docker container. Fly.io and Render have free or low tiers that can sleep. |
| Email | Optional. [Resend](https://resend.com/) has a free tier (about 3,000 emails/month, then paid). Any SMTP server works instead. |
| Stripe or card processing | Not included. Payments are recorded by hand. The payments table can store a processor reference later. Card numbers are never saved. |
| Wave | Not required after you import CSVs. |

Libraries are open source and listed in `server/package.json` (Express, PostgreSQL driver, PDFKit, bcryptjs, and others). None of them bills you.

### Run it locally

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 20 or newer.
2. Start the database:

```bash
docker compose up -d
```

3. Configure the app:

```bash
cp server/.env.example server/.env
```

Generate a session secret and put it in `server/.env`:

```bash
openssl rand -hex 32
```

The sample `DATABASE_URL` matches the Docker Compose database. Change it before any public host.

4. Install and start:

```bash
cd server
npm install
npm run create-admin -- --email you@example.com --name "Your Name" --password "at-least-12-characters"
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) for the public site and [http://localhost:3000/admin](http://localhost:3000/admin) for the office. The first visit with an empty user table also offers `/admin/setup`.

`npm test` checks money math, CSV import rules, and PDF generation. It does not need a database.

### First-time settings

In **Settings**, add the street address and contractor license when you want them on PDFs. Both start blank on purpose. Currency starts at USD. Time zone starts at `America/Los_Angeles`. Tax is entered per estimate or invoice. Services are not marked taxable, and their prices are blank until you set them.

The service list is a catalog of drywall work (hanging, taping, level 4, level 5, and so on). It is not a price list.

### Email

Leave the email variables empty and the office still downloads PDFs and copies customer links.

To send mail, set `EMAIL_FROM` and either `RESEND_API_KEY` or `SMTP_HOST`. The from-address must be a domain you have verified with that provider. Keys stay in `server/.env` on the server. They are not sent to the browser.

Reminders and follow-ups are the same send form with your own message. There is no background mailer. Delivery status is what the provider returned (`sent` or `failed`), not a mailbox read receipt.

### Customer links

Activate a link when an estimate or invoice leaves draft. The token is long and random. Turn the link off or replace it from the document page. Drafts and disabled links look the same to a visitor: unavailable.

Accepting an estimate stores the person’s name, the time, and this sentence: “I acknowledge that I accept this estimate and its total. This acknowledgment is not a construction contract.” It is not a construction contract.

Internal notes, labor and material costs, and other customers’ records are not on the public page or the PDF.

### Wave import

Export customers, invoices, and payments from Wave as CSV. In **Import and export**:

1. Import customers, then invoices, then payments.
2. Match the columns. Preview shows errors and duplicates.
3. If any row has an error, nothing from that file is imported.
4. Duplicate emails and invoice numbers are skipped.
5. An invoice without line items is stored as one historical line for the total.

If the invoice file includes an amount paid, the importer records that payment. Do not import those same payments a second time.

You can download customers, invoices, and payments as CSV, or a JSON file of the business tables. The JSON file does not include password hashes or the files in `server/uploads/`.

### Backup

From the machine that can reach Postgres:

```bash
pg_dump --format=custom --file=gdi.dump "$DATABASE_URL"
tar -czf uploads.tar.gz -C server uploads
```

Keep both files somewhere you control, off the server. A weekly copy is a reasonable start.

### Restore

This replaces the data in the target database. Point it at a database you intend to overwrite.

```bash
createdb gdi
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" gdi.dump
tar -xzf uploads.tar.gz -C server
```

Then start the app. Migrations that are already recorded in `schema_migrations` are not run again.

### Deploy later

The live site is still GitHub Pages. Deploying this app means running `server/` on a host with `DATABASE_URL`, a long `SESSION_SECRET`, `NODE_ENV=production`, and `APP_BASE_URL` set to the public https URL. Set `TRUST_PROXY=1` only when a reverse proxy sets `X-Forwarded-For`.

`Dockerfile` builds that app. The image includes the public HTML so one process serves both the marketing pages and `/admin`.

Do not point `guerrasdrywall.com` at the new host until you have restored a database backup drill, set the session secret, and decided the Formspree contact form should stay as it is. Changing DNS is a separate step and was not done with this code.

### Security notes

- One owner login. Passwords are hashed with bcrypt.
- Admin pages require a session. Customer links are unguessable and can be revoked.
- Queries use parameters. Pages escape text. Admin and customer pages send `noindex`.
- Login and public responses are rate limited.
- Do not put `server/.env` in git.
