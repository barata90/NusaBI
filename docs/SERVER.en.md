<p><a href="SERVER.en.md"><picture><source media="(prefers-color-scheme: dark)" srcset="tab/english-on-dark.svg"><img src="tab/english-on.svg" alt="English (this page)" height="42"></picture></a><a href="SERVER.md"><picture><source media="(prefers-color-scheme: dark)" srcset="tab/indonesia-off-dark.svg"><img src="tab/indonesia-off.svg" alt="Bahasa Indonesia" height="42"></picture></a></p>

# NusaBI for a team

NusaBI in the browser is enough for one person with their own files. An office usually needs more: data straight from the database, an account for everybody who then sees only their own rows, new data every morning, and reports that stay fast with a hundred million rows.

The folder `server/` holds one program that does all of this. An office runs it on its own computer. Reports, accounts and data never leave that computer, and nobody pays for a licence.

You build reports in the same NusaBI. Only a few buttons are new: **Import from a database**, **Publish to the server**, **Updates**, **People** and **Email**.

## Try it on your own computer

With Docker:

```bash
docker compose -f server/example/compose.yaml up --build
```

Open http://localhost:8080. The example has a PostgreSQL database with the sales of an invented shop. Mails that NusaBI sends stay on your computer, and you can read them at http://localhost:8025.

| Name | Password | Sees |
|---|---|---|
| `admin` | `coba-nusabi-admin` | everything, also the page **People** |
| `direktur` | `coba-nusabi-direktur` | the sales report, all rows |
| `manajer` | `coba-nusabi-manajer` | the same report, only the rows of the island Java |

Without Docker you need Node.js 22.13 or newer. This example uses a SQLite file:

```bash
npm ci && npm run build
```

```bash
npm ci --prefix server && npm run build --prefix server
```

```bash
npm run example --prefix server
```

The example speaks Indonesian. Choose English at the top of the page, or on the sign-in page.

## Set it up for an office

All settings are in one file, `nusabi-server.json`. A value that begins with `$` comes from an environment variable, so no password has to be written into the file.

```json
{
  "title": "Office reports",
  "language": "en",
  "timezone": "Asia/Jakarta",
  "store": "data",
  "port": 8080,
  "address": "https://reports.example.org",
  "databases": {
    "sales": {
      "type": "postgres",
      "title": "Sales database",
      "host": "db.example.org",
      "database": "sales",
      "user": "nusabi",
      "password": "$DB_PASSWORD",
      "encrypt": true
    }
  }
}
```

Try the connections, then start:

```bash
node server/dist/main.js check nusabi-server.json
```

```bash
node server/dist/main.js nusabi-server.json
```

At the first start the program prints a name and a password for the first administrator. The password works once. Two more commands: `password <name>` makes a new password, and `refresh <report>` updates one report at once.

| Setting | Meaning |
|---|---|
| `title`, `language` | The name on the sign-in page, and the first language (`id` or `en`). Everybody can choose their own language. |
| `store` | The folder for reports, data and accounts. |
| `host`, `port` | `127.0.0.1` and `8080` by default. Then only this computer can open the page. |
| `address` | The address that readers open when another program (a reverse proxy) stands in front, for example `https://reports.example.org`. |
| `https` | Your own certificate: `{ "certificate": "…", "key": "…" }`. |
| `timezone` | For schedules, the date of today, and messages. |
| `look` | A folder with `look.css`, fonts and pictures of the company. All pages for readers use it. |
| `databases` | The connections, see below. |
| `company` | Sign-in with the account of the company, see [People and rights](#people-and-rights). |
| `mail`, `messages` | See [Email and messages](#email-and-messages). |
| `reports`, `people` | Reports and accounts that are kept together with the settings, for example in Git. A report has a `title`, a `file`, and if wanted a `schedule` (`{ "at": "06:30" }` or `{ "minutes": 60 }`) and `live` (follow the source every 1 to 60 minutes). A report is published again when its file changes. An account is only made when it does not exist yet. |
| `limits` | `rows` (most rows for one chart, 200,000 by default), `seconds` (longest calculation, 60 by default), `memory` and `threads`. |

When other computers can open the address, the program refuses to start without encryption (`https`, or an `address` that begins with `https://`).

## Databases

| `type` | What it needs | Tested with |
|---|---|---|
| `postgres` | `host`, `database`, `user`, `password`, `encrypt`, `timezone` | PostgreSQL 17 |
| `mysql` | `host`, `database`, `user`, `password`, `encrypt` | MySQL 8.4 |
| `sqlserver` | `host`, `database`, `user`, `password`, `encrypt` | SQL Server 2022 |
| `oracle` | `host`, `database` (service name), `user`, `password` | Oracle 23 |
| `sqlite`, `duckdb` | `path` | real files |
| `folder` | `path` to a folder with Excel, CSV, Parquet or JSON files. Files of one kind in a subfolder become one table | 32 sample files |
| `web` | `addresses`: the name of each table and the address of its file, for example open data of a government | a stand-in |
| `bigquery` | `project`, `path` (key file) or `key`, `dataset`, `location` | the BigQuery emulator and a stand-in |
| `snowflake` | `account`, `database`, `warehouse`, `user`, `key` or `token`, `schema`, `role` | a stand-in that follows the official documentation |
| `databricks` | `host`, `warehouse`, `catalog`, `token`, `schema` | a stand-in that follows the official documentation |

`encrypt`: `true` also checks the certificate of the database, `"unchecked"` encrypts without that check, `false` does not encrypt.

Use a database account that can only read. NusaBI also opens every connection for reading only, and passes on nothing but one `SELECT`.

In the editor, **File, Import from a database** lists the tables and shows their first rows. For a large table the first 100,000 rows are enough to build a report. Once it is published, the server reads all rows, unless you choose [only the last days](#large-data).

## People and rights

The page **People** says who may read which report. For every report there are three choices: nothing, all rows, or only the rows of a role. Roles are made in the report itself, under **Govern, Who sees what**.

The server keeps one data file for each role, with only the rows that this role may see. The questions of a reader run on the file of their role. So nobody can find the rows of others, not even by writing SQL.

**The account of the company.** Microsoft Entra ID, Google, Okta, Keycloak and other services that use OpenID Connect can be used to sign in:

```json
"company": {
  "name": "Microsoft",
  "issuer": "https://login.microsoftonline.com/<tenant>/v2.0",
  "client": "<application id>",
  "secret": "$COMPANY_SECRET",
  "groups": {
    "<group of the directors>": { "reads": { "sales": "*" } },
    "<group of the data team>": { "edits": true }
  }
}
```

Register the return address `https://reports.example.org/api/company/back` with that service. The rights of a group hold for all its members, and are read again at every sign-in. The way was tested with Dex, a real account service that follows the same standard. Microsoft and Google have not been tried with the accounts of a real office yet.

## New data every morning

The schedule is chosen when a report is published: every day, Monday to Friday, every hour, or only with a button. At every update the server

1. reads all tables from their source into a new folder,
2. runs the same cleaning steps as the editor,
3. checks the rules for the data,
4. separates the rows of every role,
5. replaces the old data in one step, and then calculates all pages, so that they open at once.

When an important rule is broken, a column is missing or a database does not answer, the new data is not used. Readers still see the last good data with its date, and **Updates** says why. The same page keeps the last 20 versions of a report.

**Follow the source.** Tick **Follow the source while somebody is reading** when you publish, and choose how often, at most every minute. As long as somebody has the report open, the data is read again and the numbers change by themselves, without a click. The database is asked once, no matter how many people read. When nobody reads, it is not asked at all. This works together with the normal schedule.

Other reports change by themselves too: a page that stays open shows new data within 15 seconds after an update. A page that nobody has touched for five minutes does not keep its session alive, so the person still has to sign in again after 12 hours.

Automatic updates with the same result are written down as one line, and are reported only once a day.

## Email and messages

```json
"mail": { "host": "smtp.example.org", "user": "reports@example.org", "password": "$MAIL_PASSWORD", "from": "Reports <reports@example.org>" },
"messages": [
  { "type": "teams", "address": "$TEAMS_ADDRESS", "when": ["problem"] },
  { "type": "mail", "address": "data-team@example.org", "when": ["problem", "done"] }
]
```

**Mails for readers.** Everybody asks for their own mail with the button **Email** in the list of reports, and it only goes to the address of their account. It comes every day after the first update, or only when a number passes a limit that the reader has set. It holds the numbers and conclusions of every page, calculated from the rows of the reader's role, with PowerPoint or Excel if wanted. The rights are checked again before every mail. An account of the company that has not signed in for 60 days gets no more mails.

**Messages for the people who look after the data.** A message can go to Microsoft Teams, Slack, another web address (`webhook`) or by email. The choices for `when` are `problem` (new data is not used, or a rule is broken), `done` (all is well) and `comment` (a reader wrote a comment).

## Comments

The button **Comments** opens a panel beside the page. Every reader can write about one chart or about the whole page, for example why a number changed. A comment keeps the date of the data and what was selected, so it stays clear which number it is about, even after new data has arrived. Other people see it within 15 seconds, without loading the page again.

A comment can name a number. So it is only shown to people who see the same rows and to people who see all rows. The writer can choose to show it to everybody who reads the report. The writer and the people who build reports can remove it.

## Large data

The server calculates, and the browser only receives results. So reports also open fast on a phone.

**Only the last days.** For a very large table, open **Very large tables** when you publish: choose the date column, and how many days are read again each time. Older rows come from the update before. Rows that were changed or deleted in those days are noticed, and rows without a date as well. A change in an older row arrives when all rows are read again: by itself once a week, when the columns of the table change, or with the button **Read all rows** under **Updates**. This works for every kind of database except files (`duckdb`, `folder`, `web`).

Measured on a computer with 2 processors at 2.1 GHz:

| What | Time |
|---|---|
| Full update with 100 million rows of sales (Parquet files, 1,036 MB), two rules and one role | 11.7 seconds |
| Full update with 20 million rows from PostgreSQL | 55.9 seconds |
| The same update, only the last 35 days (506,357 rows) | 7.0 to 8.2 seconds |
| One chart about 100 million rows that nobody has opened before | 0.3 to 4.6 seconds |
| A page with six charts after the update | 0.009 seconds |
| 1,000 people sign in, 20 at the same time, and open the first page of a staff report (11 questions) | 55 seconds together |

You can repeat what was measured with 100 million rows with `NUSABI_PERF_ROWS=100000000 npx vitest run tests/large.test.ts` in the folder `server/`. With a database, the time of an update depends on the database and the network.

## Security

- Passwords are kept as scrypt results. After five wrong tries the next one has to wait, up to 15 minutes.
- A session ends after 12 hours without use, and at once when the password changes or the account is deleted.
- Every address checks the rights of the person. A report that is not shared is answered like a report that does not exist.
- A reader's question can only be one `SELECT`. It runs in an engine that cannot open other files, with a limit for rows and time.
- The pages follow the same strict browser rules (CSP) as the version on the web.

## Backup and moving

Everything that needs a backup is in the folder `store`. Stop the program, copy the folder, and start it anywhere else. To get a new version of NusaBI, fetch the code, build it and start again. Old reports still open.

## What is still missing

- The server keeps its own copy of the data, which can be up to one minute old. Charts that ask the database itself at every click do not exist.
- One server serves one office. Work cannot be shared between several servers yet.
- Snowflake and Databricks have never been tried with a real account.

## How it is tested

`npm test --prefix server` runs the tests. Real databases take part when their addresses are given in environment variables. On GitHub all of them run with every change (`.github/workflows/ci.yml`): PostgreSQL, MySQL, SQL Server, Oracle, the BigQuery emulator and Dex. Tests in a real browser are in `e2e/server/`, and the Docker example runs from its start until the mail has arrived.

The engine on the server and the engine in the browser use the same code and the same version of DuckDB. A staff report with 24 tables was read twice, from its files and from PostgreSQL: all 82 numbers and all charts on 12 pages were the same, for all rows and for one role.
