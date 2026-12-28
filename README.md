<p><a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/tab/english-on-dark.svg"><img src="docs/tab/english-on.svg" alt="English (this page)" height="42"></picture></a><a href="README.id.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/tab/indonesia-off-dark.svg"><img src="docs/tab/indonesia-off.svg" alt="Bahasa Indonesia" height="42"></picture></a></p>

# NusaBI

**NusaBI is my own version of Power BI. I built it alone, from the engine that calculates to the screens, and it is still growing.** You build and read reports in the browser. Every click on a chart or a table is answered with an explanation, written at that moment from the numbers.

You open a file or a database table, clean it in steps, write formulas in the language of Power BI, and get pages with charts. NusaBI also checks the data with rules, tests whether a difference is real, looks ahead, and writes PowerPoint, Excel, Power BI and dbt projects. The app speaks Indonesian and English.

## Where to open it

NusaBI opens in the browser, and you can use it in place of Power BI.

| Open | What it is | What you need |
| --- | --- | --- |
| [NusaBI without an account](https://everyone-accounted-for.vercel.app/report?new) | The tool itself, empty and ready for your own file. The file stays on your device. Only the AI assistant is missing | Nothing. Click and start |
| [nusabi.vercel.app](https://nusabi.vercel.app/?lang=en) | The tool with the AI assistant | A free Vercel account and my approval, because the assistant runs on my own key. Create the account, log in, and press the button that asks for access. My Vercel plan lets in only one outside person at a time |
| [NusaBI for a team](docs/SERVER.en.md) | A server that a company runs itself, with accounts, rights and databases | Docker or Node.js |

## What runs on it

Seven of my projects use NusaBI for their dashboards. Every dashboard below opens without an account.

| Project | The question it answers | Dashboard | More |
| --- | --- | --- | --- |
| Everyone Accounted For | Where did everybody in the headcount go? 184 monthly files about two million real employees | [Open](https://everyone-accounted-for.vercel.app/report) | [Site](https://everyone-accounted-for.vercel.app), [code](https://github.com/barata90/everyone-accounted-for) |
| Every Line Checked | Which payments need a question? 3,258,830 real invoice lines, each one tested | [Open](https://every-line-checked.vercel.app/report) | [Site](https://every-line-checked.vercel.app), [code](https://github.com/barata90/every-line-checked) |
| First to Notice | What did eleven Malaysian wallets and digital banks change, and who gains? | [Open](https://first-to-notice.vercel.app/report) | [Site](https://first-to-notice.vercel.app), [code](https://github.com/barata90/first-to-notice) |
| Cause for Alarm | Which number needs a call this morning? 25 million rows from the rail network of Kuala Lumpur | [Open](https://cause-for-alarm.vercel.app/report) | [Site](https://cause-for-alarm.vercel.app), [code](https://github.com/barata90/cause-for-alarm) |
| Straight Answers | Can you trust this survey? 35,512 online interviews from three countries | [Open](https://straight-answers.vercel.app/report) | [Site](https://straight-answers.vercel.app), [code](https://github.com/barata90/straight-answers) |
| Wellhead to Boardroom | What did one late order cost? Followed from the SAP tables to the board report, on synthetic data | [Open](https://wellhead-to-boardroom.vercel.app/report) | [Site](https://wellhead-to-boardroom.vercel.app), [code](https://github.com/barata90/wellhead-to-boardroom) |
| Sunday to Thursday | Five teams, five questions, one working week, with the open data of Qatar | [Open](https://sunday-to-thursday.vercel.app/report) | [Site](https://sunday-to-thursday.vercel.app), [code](https://github.com/barata90/sunday-to-thursday) |

Each project also made the tool better. First to Notice brought the reading mode and the timeline, Cause for Alarm the line map and the calendar, Every Line Checked three more charts, and Everyone Accounted For twelve, the server for teams and the view for phones. [How it compares with Power BI and Tableau](https://everyone-accounted-for.vercel.app/nusabi#compared).

## Two ways to use it

- **In the browser only.** DuckDB-WASM does all the work on the device of the user, and no row of data is ever sent anywhere. The app is static, so a host such as Cloudflare Pages or Vercel is enough.
- **For a team**, with a small server that the office runs itself: connections to databases, an account and rights for every person, new data every morning, email, and very large data. See [docs/SERVER.en.md](docs/SERVER.en.md).

The assistant is optional. It uses one server function as the link to the provider you choose: the Anthropic API, the DeepSeek API, or a free model on OpenRouter. The assistant runs its tools in the browser to build and change the report. Only the messages of the user, a summary of the model (tables, columns and measures) and the results of the tools are sent. Added-up results are sent only if the user allows it.

## Status

Phase 1 (the first usable version) and Phase 2 (cleaning data, *time intelligence*, conditional formatting and navigation, more charts, editing and filtering, a deeper engine and quality) are done. Phase 2E then repaired what a field test had found (31 of 32 findings; see [docs/TEMUAN-UJI-LAPANGAN.md](docs/TEMUAN-UJI-LAPANGAN.md), in Indonesian). In Phase 3, five parts are done: 3A (unusual values and automatic insights), 3B (report templates), 3C (the assistant in everyday language), 3D (forecasts with seasons), and 3E (the assistant that works in steps and replaced the dialog of 3C). The rest of the plan is under [Phase 3 (plan)](#phase-3-plan). Phase 4 (deeper analysis, data governance, SQL and Python, the walk through a page, and files for PowerPoint, Excel and Power BI) is done; see [Phase 4](#phase-4-deeper-analysis-data-governance-sql-and-files-done). Phase 5 (the server for teams) is done; see [Phase 5](#phase-5-nusabi-for-a-team-done).

![The sample report of NusaBI](docs/screenshots/laporan.jpg)

## Run it

You need Node.js 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173/?lang=en, then click **Open sample report**, or drag a CSV, Excel, Parquet or JSON file into the window.

The app starts in Indonesian. The address above opens it in English, and the menu at the top changes the language at any time. The data and the page names of the sample report stay in Indonesian, so this guide gives a page name as you see it on the screen, with its meaning behind it.

To try cleaning data: open the sample report, choose **Data** → the table **Toko** (shops) → **Transform**. Click any step to see a preview and the number of rows it removed, change its settings, then choose **Apply to model**. The page **Hasil Transformasi** (results of the cleaning) uses that table and the derived table **Ringkasan Produk** (product summary).

To try conditional formatting and navigation: open the sample report and choose the page **Format & Navigasi** (formatting and navigation). Click the button **Elektronik 2024** or **Tren kuartal 2024** (each applies a bookmark), then the arrow button to go back. Select a table or a matrix, and add or change a rule in the panel **Visualizations** → **Conditional formatting**; the canvas follows at once. Open the panel **Bookmarks** in the bottom bar to save the state of the page, the slicers, the cross-filter and the drill.

To try the advanced charts: open the sample report and choose the page **Visual Lanjutan** (advanced charts). Click a stage of the funnel to filter the other charts, switch on **Drill mode** on the treemap and click a category, and use the table button in the corner of a chart to see the numbers behind a waterfall, a map or a heatmap. To make your own map: add a **Choropleth map**, fill the wells **Location** and **Values**, then click **Import GeoJSON…** in the panel **Format** and choose `samples/wilayah-sederhana.geojson` (or drag a `.geojson` file into the window). Places that do not match and areas without data are listed below the map.

To try filters, undo and redo, and slicers that work together: open the sample report, choose the page **Filter & Interaksi** (filters and interaction), then open the panel **Filters** in the bottom bar. This page is filtered to the current year with 31 December 2024 as the reference date; change the date or the type of filter and the numbers follow at once. Select the table **Produk teratas** (top products) to see a Top 5 filter on one chart. Choose a category in the slicer, then open the page **Ringkasan** (summary): the category slicer there has the same selection. Click **Read** in the header for reading mode (the button **Top 3 produk** then works directly, and hidden filter cards are not shown), and **Edit** to go back to building. Every change of the layout can be undone with Ctrl/Cmd+Z or the arrow buttons in the header.

To try *time intelligence*: open the sample report, choose the page **Time Intelligence**, and change the year slicer. In **Data** → **Date table**, make a new date table from `Penjualan[tanggal]` (the sales date; the relationship is made for you), or open the table **Kalender** (calendar) → **Date table…** to see the checks of the date table. In **Model** → **Gallery**, choose a pattern (year to date, month to date, previous period, growth on the year or the month, moving average, share of total), a base measure and a date column; the new measure opens in the editor.

To try the advanced *measure* functions: open the sample report and choose the page **Fungsi Lanjutan** (advanced functions, filtered to 2024). The column chart compares sales by transaction date and by payment date (an inactive relationship, switched on with USERELATIONSHIP), the month names run from January to December because of *sort by column*, and the columns have conditional formatting (colour and pattern) with a legend. The cards use VAR, iteration with *context transition* (`AVERAGEX(VALUES(…), [Total Penjualan])`) and CALCULATETABLE; the table uses ENDOFMONTH and NEXTMONTH. In **Data** → **Kalender** → **Sort by column**, change or remove the order of the month names (a column with more than one value per name is refused, with examples). In **Model**, the inactive relationship `Penjualan[tanggal_lunas]` shows how to use it. Select a bar, column, line, area or scatter chart and add a rule or a colour scale under **Conditional formatting** (also from another *measure*).

To try unusual values and automatic insights: open the sample report and choose the page **Insight**. The visual **Auto insights** shows cards for the latest period, the drivers of the change per dimension, unusual values and outliers, each with its numbers, method and threshold. Click **Explain** on the card for December 2023 to see what drove the change from November to December 2023, then choose an island in the slicer and watch every card being calculated again. Both line charts show a band for the expected range and triangles for unusual points; the table button in the corner of a chart shows the expected value, the range and the z-score of every point. Select any line or area chart, then switch on **Anomaly detection** in the panel **Format** → **Analytics** and change the threshold or the width of the window. Add a new insight visual from the panel **Visualizations**: fill the wells **Values** (a measure), **Time** (a date column) and **Dimensions**.

To try the deeper analysis: open the sample report and choose the page **Analisis** (analysis). Click **Elektronik** in the first chart: the page title, the difference test and the other charts change with it. Move **Perubahan Harga** (price change) and see the sales in that scenario. Click **Walk me through it** in the header for an explanation of the page, one chart at a time, with the right and left arrow keys.

To try data governance and SQL: open the sample report and choose **Govern**. One of the five rules is broken: three transactions use a product code that does not exist; click the number to see the rows. Under **Who sees what**, click **View as this role**, and every number shrinks to the island of Java. Choose **SQL** to ask the data directly, then **Take it to Python (.zip)**. The menu **File** has downloads for PowerPoint, Excel and a Power BI project, and **Compare with another version…**.

To try the assistant: make an API key in the Anthropic Console (https://console.anthropic.com/settings/keys), on the DeepSeek Platform (https://platform.deepseek.com/api_keys, paid from a balance, at much lower prices), or on OpenRouter (https://openrouter.ai/settings/keys, free for `:free` models with a limit of 50 requests per day, and every step of the agent uses one request). Then start the development server with that key in the environment variable `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` or `OPENROUTER_API_KEY`. With more than one key, the panel lets you choose the provider. Open the sample report, click **Ask the assistant**, and write a request in the panel on the right, for example "Make a summary page of the 2024 sales: total sales, sales per month and per category". The agent makes the page, the measures and the charts, and arranges them; every action appears in the action log. Go on with the conversation, for example "Show only the top 5 categories in the category chart" or "Add a filter for the island of Java on this page". Questions about a number, such as "What were the sales of the category Elektronik in 2024?" (the reference answer is 2,276,773,950 rupiah), and the other questions of the [NusaMart question set](datasets/sintetis/tanya-jawab-nusamart) are answered with a *measure* whose value is calculated in the browser and shown in the action log. Tick **Allow the agent to read aggregate results** before the conversation starts if that number may be sent to the provider and mentioned in the answer. **Undo last turn** (or Ctrl/Cmd+Z) takes back all changes of one turn at once. Without a key, the panel says that the assistant is not set up, and everything else keeps working.

```bash
ANTHROPIC_API_KEY=your-key npm run dev
```

```bash
DEEPSEEK_API_KEY=your-key npm run dev
```

```bash
OPENROUTER_API_KEY=your-key npm run dev
```

Other commands:

```bash
npm test
```

```bash
npm run test:e2e
```

```bash
npm run build
```

```bash
npm run perf
```

The build is written to `dist/`. `npm run perf` measures the functions of Phase 2 and Phase 3A on 1 million synthetic rows (the results are in [docs/DECISIONS.md](docs/DECISIONS.md), items 55 and 67). [docs/DEPLOY.md](docs/DEPLOY.md) explains how to publish the app for invited people only (invitations by email) and how to switch on the assistant (the API key as a *secret* in Cloudflare Pages). [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md) does the same for Vercel, with the terms of the Hobby plan to keep in mind. These three documents are in Indonesian.

## Features

### Phase 1: the first usable version (done)

**Import and data quality**
- Drag and drop CSV/TSV, Excel (.xlsx), Parquet and JSON files (arrays, NDJSON, column-oriented JSON; nested objects are flattened by one level).
- Column types are found automatically. For CSV, DuckDB reads the whole file, so that an odd value in the last rows does not break the import; if it still fails, every column is imported as text with a warning (no row disappears silently).
- Indonesian number and date formats: a semicolon as separator, a decimal comma (`1.234,56`) and dates as `dd/mm/yyyy` are recognised; separator, decimal sign, date format, *encoding* and *header* can be changed with a live preview.
- Table preview with *virtual scrolling* of rows and columns, tested with 1 million rows.
- Column profile (minimum, maximum, estimated number of different values, average, share of empty values), and a change of type that first reports how many values cannot be converted, with examples.

**Data model**
- Many tables, *one-to-many* relationships through a simple form, and relationships suggested from columns with the same name.
- Checks of a relationship: duplicate keys on the *one* side are refused, types that do not match are refused, rows without a partner (*orphans*) are reported with example values, and a relationship that would make a second filter path is created as inactive.
- Filters flow from the *one* side to the *many* side (*single-direction cross-filter*), also in models with several fact tables and in *snowflake* models.
- A diagram of the model.

**Measures (a language like DAX)**
- SUM, AVERAGE, COUNT, COUNTA, COUNTROWS, DISTINCTCOUNT, MIN, MAX, the iterators SUMX/AVERAGEX/MINX/MAXX/COUNTX with RELATED, DIVIDE, IF, SWITCH, CALCULATE with boolean filters, ALL, REMOVEFILTERS, KEEPFILTERS, and common scalar functions. Complete reference: [docs/MEASURES.md](docs/MEASURES.md) (in Indonesian).
- Compiled to DuckDB SQL. An error message says clearly what is wrong and marks the place in the expression. The editor shows the total while you type.
- BLANK behaves as in DAX (for example `BLANK + 5 = 5`, and an aggregation over no rows gives BLANK). The engine always calculates totals and subtotals anew, so that a measure that cannot simply be added up stays correct.

**Charts and interaction**
- Card, KPI (with target and trend), bar and column (clustered, stacked, 100%), line, area, pie and donut, scatter (with size), table (sorted by a click on the header, with totals), matrix or pivot table (nested rows with subtotals, columns, totals).
- A field panel with *drag and drop* into wells (axis, legend, values, tooltip and more), and the "+" menu for the keyboard. A number column becomes a measure by itself (sum, average, minimum, maximum, count or distinct count); a date column becomes the hierarchy Year → Quarter → Month.
- Slicers: list, dropdown, date range, number slider (single or multiple choice).
- *Cross-filtering* between charts (click; Ctrl/Cmd+click for more than one), *drill-down* and *drill-up* in a hierarchy, "go to the next level", tooltips in the local number format.
- A table view for every chart, for accessibility and for checking the numbers.

**Report**
- A grid canvas where you move and resize, many pages (add, rename, duplicate, delete), side panels that can be hidden.
- Light and dark theme (follows the system by default), and four category palettes tested for colour blindness.
- Save and open reports as `.nusabi.json` (model, measures, layout, slicer selections), with the data inside if you want (Arrow IPC and gzip). A report without data asks for its source files and matches the file names by itself; the import options and the changed types are applied again.
- Export a page to PNG and PDF.
- Screens in Indonesian and English.

**Quality**
- Unit and integration tests (measure compiler, planner, relationships, filters, import, formats, saving) run the compiled SQL in DuckDB-WASM and compare the numbers with manual calculations; Playwright tests run in a browser under the content security policy (CSP) of production, and every violation of it makes a test fail.
- A strict CSP without files from third-party servers (`public/_headers`).

### Phase 2A: cleaning data in the way of Power Query (done)

**The editor**
- One editor per table (the button **Transform** in the Data view) with the list of applied steps: add a step, change its settings, delete it, move it, or switch it off. Every step has a preview (the first 100 rows, with the full row count) and reports how many rows were removed or added, which values could not be converted, which rows of a *merge* found no partner, whether a separator was missing, and which BLANK cells *unpivot* skipped.
- A step with an error is marked with a clear message. Later steps are not applied, and the table uses the last valid step, so the app keeps running.
- Changes stay a draft until you click **Apply to model**.

**Operations** (they follow Power Query; details in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), in Indonesian)
- Columns: choose, remove, rename, change type (also dates written as text), split (by every, the first or the last separator, or by position), merge, format text (*trim*, upper and lower case), replace values, fill down and up, calculated columns in the same expression language as *measures*.
- Rows: filter (text, number, date, BLANK; combined with AND/OR), sort, remove duplicates, remove rows that are empty, have a certain value, or are at the top or the bottom, keep the first N rows.
- Tables: *group by* with aggregations (sum, average, median, minimum, maximum, count, count of rows, distinct count), *merge queries* (inner, left, right, full, left anti, right anti), *append queries*, *pivot*, *unpivot*, *transpose*.

**Model and saving**
- Every step is compiled to DuckDB SQL (a chain of common table expressions), and the result is a normal table of the model that can be used in relationships, *measures* and charts.
- A derived table (*reference*) is built from the final result of another table; tables that depend on it (through *merge*, *append* or a reference) are rebuilt automatically.
- The steps are saved in `.nusabi.json` (format version 2) together with the raw data, and applied again when the report is opened or a source file is replaced (**Replace source file**). Missing columns are reported, and the steps that need them are marked.
- Reports of Phase 1 (version 1) still open; an old change of a column type becomes a "Change type" step.
- New text functions for expressions: LEFT, RIGHT, MID, TRIM, SUBSTITUTE, VALUE.

### Phase 2B: *time intelligence* and advanced *measure* functions (done)

**Date table**
- A date table is made from the range of a date column (extended to full years if you want): date, year, quarter, month, month name, week (ISO), day of the week, day name, and a year-month that sorts correctly. The names of columns, months and days follow the language of the screen when the table is made. The relationship from the source column can be made at the same time, and the table is rebuilt when the source data changes.
- Any table can be marked as a date table. The check looks for BLANK, duplicates, missing dates and values with a time, with counts and examples. A badge in the Data view tells you when the mark becomes a problem after the data has changed. The automatic date hierarchy still works on the columns of a date table.

**The *measure* language**
- *Time intelligence*: TOTALYTD, TOTALQTD, TOTALMTD, DATESYTD, DATESQTD, DATESMTD, SAMEPERIODLASTYEAR, DATEADD, PARALLELPERIOD, PREVIOUSDAY, PREVIOUSMONTH, PREVIOUSQUARTER, PREVIOUSYEAR, DATESBETWEEN, DATESINPERIOD, FIRSTDATE, LASTDATE, with fiscal years, nested functions (for example the year to date of last year), totals and subtotals, date tables that are partly filtered, and the start and end of the data. The meaning follows DAX; intended differences are listed in [docs/MEASURES.md](docs/MEASURES.md) (in Indonesian).
- Filter context: FILTER, ALLEXCEPT, ALLSELECTED, VALUES, DISTINCT, SELECTEDVALUE, HASONEVALUE, ISBLANK, and also EOMONTH, EDATE, DATEDIFF and calculations with dates.
- Several filters on the same column in one CALCULATE now intersect, as in DAX, and the rows of a chart with several columns from one table show only combinations that exist (*auto-exist*).

**A gallery of ready-made *measures***: year to date, month to date, previous period (month, quarter, year), growth on the year (%), growth on the month (%), moving average over N months, and share of total (of the chart or of everything). One click makes a normal *measure* that you can edit.

**Cleaning data**: the operation "Use the first row as *header*", with automatic column types if you want.

**Saving**: report format version 3; versions 1 and 2 still open.

### Phase 2C-1: conditional formatting and navigation (done)

**Conditional formatting** (tables per column or value, matrices per value, cards and KPIs)
- Background or text colour by rules: greater or less than (with or without the limit itself), between (each limit included or excluded), equal or not equal, text contains or does not contain, empty (BLANK), and not empty. A threshold is a number or a percentage of the range from minimum to maximum; rules are read in order.
- Colour scales with two or three colours and automatic or manual minimum, middle and maximum; data bars (negative values grow to the left of zero, bars only if you want); icon sets (arrows, shapes, signs) or an icon per rule.
- The value behind a rule can be the field itself or another measure (calculated separately, so that the rows of the chart do not change).
- Matrix: formatting of value cells, subtotals (parent rows and the Total column) and the Total row is set separately; automatic ranges are calculated per group of cells.
- Named palettes with light and dark variants, tested for contrast. Every colour rule comes with a shape and a text (tooltip, screen reader, and visible text on a card or KPI), so that the meaning never depends on colour alone.
- A panel in **Format** with a live preview (the canvas changes too); a broken format is marked with the reason, and all rules are saved in the report.

**Bookmarks**
- They save the active page, the slicer selections, the cross-filter and the drill. In the list, a bookmark can be applied, renamed, moved, updated with the current state, and deleted.
- A bookmark that points to a page, slicer, chart or column that no longer exists is marked in the list; when it is applied, the missing part is skipped and reported, and the report stays intact.

**Navigation buttons**
- A **Button** on the canvas with text, an icon or both, in four styles (primary, secondary, outline, without background). It goes to a page, applies a bookmark, goes back, or clears all filters of the page. It works with the keyboard, has a tooltip, follows the light and dark theme, and is marked when its target was deleted.
- A page history for going back, also with the arrow button in the page bar.

**Saving**: report format version 4; versions 1 to 3 still open with the same look and the same numbers.

**Quality**: browser tests that click a chart now wait for the signal that it is drawn (`data-chart-ready`), so they are stable on a busy machine.

### Phase 2C-2: advanced charts (done)

**New charts** (all with field wells in the panel, cross-filter, tooltips in the local number format, a table view, light and dark theme, palettes safe for colour blindness, and export to PNG and PDF)
- **Waterfall**: increases and decreases from a running total, total bars from the engine, subtotals per group (optional), connecting lines, labels with + and −, and a line pattern for decreases. A gap caused by a measure that cannot be added up is reported; categories over the limit are combined into "Other".
- **Funnel**: centred bars whose width is exactly in proportion to the value, with the percentage of the first or the previous stage.
- **Gauge**: value, minimum, maximum and target from a measure or a fixed number (automatic as in Power BI), the share of the target reached, and a note when the value is outside the range.
- **Treemap**: a hierarchy with drill and nested levels ("next level"); zero, negative and empty values are reported.
- **Heatmap**: a matrix of rows and columns with a colour scale (one direction or two), drill on the rows, a line pattern for cells without a value, and a legend of the scale.
- **Choropleth map**: the user imports a GeoJSON file, the matching property is chosen automatically or by hand with the number of matches, names and codes match without regard to capital letters, and the report lists places that do not match, areas without data, and duplicate places. The GeoJSON can be saved in the report (up to 5 MB, with a warning) or imported again when the report is opened.
- Drill works on the waterfall, funnel, treemap and heatmap.

**Repairs**: long labels on cards and KPIs (for example "Penjualan YTD Tahun Lalu") wrap over two lines and have a tooltip with the full text; text values on a card are no longer cut off.

**Saving**: report format version 5; versions 1 to 4 still open with the same look and the same numbers.

### Phase 2D-1: editing and filtering (done)

**Undo and redo**
- Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z (or Ctrl+Y), and buttons in the header with the name of the change in the tooltip. They cover the layout, the settings and format of charts, pages, filter cards, bookmarks, slicer groups, relationships, *measures*, cleaning steps (the table is rebuilt from the raw data), table names, the date table mark, and hidden fields.
- A history of 100 steps; changes in a row (typing a title, moving with the arrow keys) are combined. The history is cleared when a report is created or opened and when a table is added or removed; data (imports, replaced source files), slicer selections, the *cross-filter* and the *drill* are not part of *undo*.

**The filter panel** (for one chart, a page, or the whole report)
- Basic filters (include or exclude values), advanced filters (up to four conditions with AND/OR, also empty and not empty), number and date ranges with each limit included or excluded, relative dates (the last N days, weeks, months, quarters or years, the current period, the previous N calendar periods, with a fixed reference date if you want), and Top N by a *measure* for one chart (ties are included, as in TOPN).
- Every card can be locked and hidden for reading mode. All levels intersect with the slicers, the *cross-filter* and the *drill*; ALLSELECTED restores them like slicers. Bookmarks now save the filter cards; old bookmarks still apply without changing the filters.

**Slicers that work together**: a group per slicer, and a list of pages to add a copy to; the selection is the same on every page, also when a bookmark is applied.

**Hidden fields**: tables, columns and *measures* can be hidden from the field panel of the report (they still work in the model, in *measures*, in filters and in charts that already use them), with the option "Show hidden items".

**Edit mode and reading mode**: a switch in the header. In edit mode, a click on a navigation button selects it (Ctrl/Cmd+click runs the action); in reading mode the buttons work directly, and the layout and the building panels are locked.

**The category "Other"** on pie, donut and treemap: the N largest categories or a percentage threshold; the engine calculates "Other" over the combined categories, so the total stays right, also for a *measure* that cannot be added up.

**Saving**: report format version 6; versions 1 to 5 still open with the same look and the same numbers.

### Phase 2D-2: a deeper engine and quality (done)

**The *measure* language** (the meaning follows DAX; intended differences are listed in [docs/MEASURES.md](docs/MEASURES.md), in Indonesian)
- Variables with `VAR … RETURN` in any place of an expression, calculated once in the context where they are defined (not again inside CALCULATE), also as table variables and as constants for the number of intervals in a date function.
- USERELATIONSHIP for inactive relationships (two dates), also as a filter of TOTALYTD/QTD/MTD; a second filter path is refused with a clear message.
- STARTOFMONTH/QUARTER/YEAR, ENDOFMONTH/QUARTER/YEAR (as a value and as a filter, with fiscal years), and NEXTDAY/NEXTMONTH/NEXTQUARTER/NEXTYEAR.
- CALCULATETABLE as the table of COUNTROWS and the iterators, as a variable, and as a filter of CALCULATE in the form of VALUES/DISTINCT or a date table function.
- *Context transition* when iterating over one column: `SUMX`/`AVERAGEX`/`MINX`/`MAXX`/`COUNTX` and `COUNTROWS(FILTER(…))` over `VALUES`, `DISTINCT` or `ALL(Table[Column])` accept a *measure*, over exactly the same values as in DAX (with the BLANK row for keys without a partner).

**Model and charts**
- Sort one column by another (*sort by column*, for example month names by month number), with a check that every value has one sort value. It applies to charts, legends, tables, matrices, heatmaps, slicers and the filter panel, and can be undone.
- Conditional formatting on bar, column, line, area and scatter charts: the fill colour from rules or a colour scale (also from another *measure*), with a pattern or symbol per rule, an explanation below the chart, and a line in the tooltip.

**Quality and speed**
- Charts load only when they are needed: the main bundle went from 1.88 MB (568 kB with gzip) to 1.16 MB (324 kB with gzip).
- A speed test of the functions of Phase 2 on 1 million rows (`npm run perf`, with a light version in the normal tests); a daily year-to-date became about 26 times faster by adding up before the *join* with the dates.
- GitHub Actions v7 (Node 24), a review of `npm audit` with safe patch and minor updates, and leftover files removed from the root folder.

**Saving**: report format version 7; versions 1 to 6 still open with the same look and the same numbers.

### Phase 2E: repairs after the field test (done)

**Import in the production *build***
- Excel, JSON and Parquet now import under the CSP of production (without `'unsafe-eval'`). The build fails if code that needs `eval` or `new Function` gets into it, and every browser test fails on a violation of the CSP.
- Files that are not supported (also the old `.xls`) are refused with a message in the file picker, as with drag and drop.

**Numbers and dates without a silent misreading**
- A number such as `12.500`, which can mean 12,500 or 12.5, is marked in the import dialog with an explicit choice. By default the point is a thousands separator in files separated by semicolons that have no other number with a decimal point; the reading that was used is announced after the import.
- **Change type** from text to number has a number format (automatic, decimal point, Indonesian `1.234,5`, international `1,234.5`) that reads currencies, percentages and, if you choose it, brackets as negative. Values with two possible readings, such as `2.300`, are named in the conversion report; whole numbers no longer round fractions silently.
- **Change type** to date knows Indonesian and English month names and the serial numbers of Excel; Automatic chooses the format that reads every value. An ISO date without a time is imported as a date, and times from Excel are no longer one millisecond off.
- IDs above 2^53 (identity numbers, account numbers) are shown, filtered and matched with the exact digits; whole numbers outside the range of BIGINT (20-digit tracking numbers) are imported as text with a warning.
- The encoding of a CSV file is detected (also Windows-1252 from Excel on Windows); title rows above the *header* and total rows that were verified can be skipped when a report export is imported.

**Resilience and clarity**
- An *error boundary* around the app, every view, every dialog and every chart: when drawing fails, you can try again, undo, or save the report, and the screen never turns white. Moving a chart quickly with the arrow keys no longer freezes the app.
- Engine errors and broken files are shown as sentences in the language of the screen, without pieces of SQL; a *measure* that fails while it is calculated is refused in the editor.
- The suggested relationships are checked against the values, and rows without a partner are named; renaming a key column in a cleaning step also updates the relationships, *measures* and charts; a changed column type in a source file that is linked again is announced.
- The data grid reaches the last of millions of rows and always shows the latest values; a running import can be cancelled; saving millions of rows inside a report no longer freezes the screen (the encoding runs in a Web Worker).
- A page as PDF is compressed (about the size of a PNG) and has a text layer that can be searched; numbers in tables are not cut off with dots.

**Saving**: report format version 8; versions 1 to 7 still open with the same look and the same numbers. The new import rules apply only to new imports (`importRules`), so an old report that reads its source files again with the saved options gives the same numbers.

### Phase 3A: unusual values and automatic insights (done)

**Methods that can be verified** (details in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), part 3A, and [docs/DECISIONS.md](docs/DECISIONS.md), items 64 to 66, both in Indonesian)
- Expected value = the centred moving median (5 points by default) plus the median of the residuals; the modified z-score (Iglewicz and Hoaglin) uses the scale MAD ÷ 0.6745, or MeanAD × 1.2533 when MAD = 0. A point is marked when |z-score| is above the threshold (3.5 by default); that is the same as a value outside the expected range.
- Large changes: the modified z-score of the change between two periods, compared with all changes in the series. Outliers in a dimension: the modified z-score of each member, compared with the median of all members.
- All values of a *measure* come from the *planner* with the filters of the chart (slicers, *cross-filter*, filter panel, Top N), and the statistics are calculated in DuckDB on that result. So a *measure* that cannot be added up, and *time intelligence*, stay correct. Series and dimensions that are too short, periods with a BLANK key, periods without a value and row limits are named in a note, never dropped silently.

**The visual "Auto insights"** (wells Values, Time, and up to six Dimensions)
- Cards for the latest period (compared with the period before and the same period last year), the drivers of the change per dimension (the difference of each value, its share of the total difference, and a warning when the measure cannot be added up), unusual values, large changes, and outliers. Every card names its numbers, method, threshold, scale and number of points.
- The button **Explain** on a card with an unusual value or a large change calculates the drivers for that period; **Back to the latest period** restores the card.
- The unit is day, month, quarter or year (automatic, from the smallest date part in the well Time); a column that is not a date makes a series in the order of its values. The threshold and the width of the window can be set and undone.

**Unusual values on line and area charts** (panel **Format** → **Analytics**)
- A band for the expected range, a triangle up or down for an unusual value (shape and colour), *tooltip* lines (expected value, range, z-score), an explanation with the method below the chart, and extra columns in the table view.
- It looks at the first *measure*, in the order of the axis, up to 5,000 points. It is not available when the well Legend is filled or on a 100% area chart, and the reason is shown.

**A daily date axis**: every date column in a well has a choice of date parts (Year, Quarter, Month, Day, or **Full date**). A date column that you drag to the axis still becomes the hierarchy Year → Quarter → Month; choose **Full date** and remove the other parts for a daily line chart with anomaly detection.

**Engine**: a sort column `__nusabi_ord` in the query of the *planner* (`PlanRequest.ordinal`), so that the statistics follow the order of the axis, also with *sort by column*.

**Saving**: report format version 9; versions 1 to 8 still open with the same SQL and the same numbers.

### Phase 3B: report templates (done)

The menu **File** → **Report from template…** (or the button **Report from template** on the first screen) opens a gallery with three templates: **Sales**, **Finance** and **Inventory**. Every template is a star model (fact tables, dimension tables, a date table) with relationships, *measures* and report pages. The names of tables, columns, *measures* and pages follow the language of the screen when the template is applied. The rules are in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), assumptions 180 to 193, and [docs/DECISIONS.md](docs/DECISIONS.md), items 69 to 71 (in Indonesian).

**How to try it**
- **Try with sample data** opens a new report with real data: Online Retail II (UCI) for Sales, the budgets that 34 Indonesian provinces carried out from 2012 to 2020 (World Bank INDO-DAPOER) for Finance, and the weekly US petroleum stocks of 2023 and 2024 (EIA) for Inventory. The matching dialog opens with suggested pairs of columns; press **Apply template**.
- **Use my data** works with the tables that you have imported. Choose a source table for every table of the template, check the pairs of columns and their status (matches, type changed, derived from other columns, not available), then apply it.

**Matching the columns**
- Tables and columns are suggested by the synonyms of their names (Indonesian and English) and by type; every suggestion can be changed.
- A dimension table comes from a table of the user, or is made from the different values of a key column in the fact table. A missing column can be made from others: sales = quantity × unit price, a date from year and month, a journal amount = debit − credit, net movement = in − out, or in and out from one signed quantity.
- Dates and numbers stored as text are converted with a format that you can choose per column; category columns (income and expense accounts) are mapped value by value.

**Checks before it is applied** (in DuckDB, without changing the data)
- Errors that stop it: a required fact table without a source, a required column that is missing and cannot be made from others, types that do not fit, one column used for two columns of the template, one table used for two tables of the template, a dimension key that is not unique, and a category column without a mapped value.
- Warnings with example values: values that cannot be converted, a time that is dropped, fact rows without a partner in the dimension, empty keys, several attributes per key in a dimension made from facts, and values without a category. Columns of the user that the template does not need are listed per table.
- The preview says how many pages, charts, *measures* and relationships will be made, and which parts are skipped because there is no data for them (for example charts per shop without a table of shops, or the budget page without a budget table).

**When it is applied**
- The tables of the user get labelled cleaning steps (rename a column, change a type, category column, derived column) that can be checked and changed in the editor. Dimension tables from facts, the date table, relationships, *measures* and pages are new; relationships are checked with the rules of the relationship dialog, and *measures* are compiled against the final model.
- The pages of the template replace an empty report, or are added after the existing pages. If a chart is skipped, the other charts in its row are widened to close the gap.
- If something fails halfway, the new tables are removed and the tables of the user go back to their earlier data. The summary names the pages, tables, relationships and *measures* that were made, and the parts that were skipped.

**Tests**: every template is applied in a test, on synthetic and on real data, through the import of the app. The *measures* give the same numbers as SQL on the raw data; the total income and expenditure per province and year equal the totals reported by the World Bank (608 values); the closing stock of every product in every week equals the weekly stock reported by the EIA (520 values); and every chart on the resulting pages can be calculated without an error.

**Saving**: the report format stays at version 9, because a template uses only parts of a report that already existed.

### Phase 3C: the assistant in everyday language (done, replaced by Phase 3E)

This part describes the state at the end of Phase 3C. The question dialog was replaced by the agent panel of Phase 3E; the providers, the API keys, the server function, the summary of the model, the example values and the check of text values are still in use.

The button **Ask the assistant** in the header opened a dialog for questions in everyday language, in Indonesian or English, following the language of the screen. The provider that you choose, which is the Anthropic API (the model is named in `src/assistant/server/anthropic.ts`), the DeepSeek API (model `deepseek-flash`) or a free model on OpenRouter (router `openrouter/free`), suggests *measures* in the language of NusaBI and one chart. NusaBI checks the suggestion and calculates its values in the browser before the user adds it to the report. The rules are in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), assumptions 194 to 217, and [docs/DECISIONS.md](docs/DECISIONS.md), items 72 to 78 (in Indonesian).

**What is sent**
- The question and a summary of the model: the names of tables and columns with their types, the number of rows, the relationships and the *measures*. The summary can be opened in the dialog before you ask. Rows of data are not sent.
- Example values of text columns, only if the user ticks the box (at most 20 values per column, and only columns with at most 50 different values). In the repair round, NusaBI can name the spelling of one value that equals the value written by the assistant apart from capital letters, with its column; the dialog says so.
- Requests go to `/api/asisten` on the same origin, a Cloudflare Pages Function or a Vercel Function that keeps the API key as a *secret*. The CSP does not change, and the key is never in the browser.
- The destination follows the provider chosen in the dialog and is named in its privacy text. With DeepSeek, the dialog also says that, according to the privacy policy of DeepSeek, the data is processed and stored in the People's Republic of China and may be used to train models. With the free variant of OpenRouter, the dialog says that OpenRouter chooses the model, that the data policy is that of the model's provider, and what the usage limits are. A request is never sent on to another provider by itself.

**Checks before use**
- Every expression is compiled with the same *measure* compiler as in the editor. Names that are already taken, references to columns or *measures* that do not exist, empty required wells, and date parts on a column that is not a date are reported as problems.
- Text values in a filter (for example `Produk[kategori] = "kopi"`) are looked up in the data. If a value is not there, NusaBI looks for the same spelling without regard to capital letters, in that column and in other text columns, and names the column and the spelling it found.
- Problems are sent back to the assistant once for repair. A suggestion that still has problems is shown with them and cannot be added.
- DuckDB calculates the values of new *measures* and of the answer in the browser, as a total without the filters of the report.

**Adding it**: the button "Add to report" put the new *measures* and the suggested chart (card, bar, column, line, area, pie, table or matrix) on the active page as one *undo* step.

**Usage**: for every question the dialog shows the input tokens (with those read from the *cache*), the output tokens, the number of requests and the name of the model. A question takes one request, or two if the first suggestion needs a repair.

**Switching it on**: locally with `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` and/or `OPENROUTER_API_KEY` for `npm run dev` (see [Run it](#run-it)); in production with a *secret* of the same name in Cloudflare Pages ([docs/DEPLOY.md](docs/DEPLOY.md), part 5) or in Vercel ([docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md), part 2). The optional variable `ASSISTANT_PROVIDER` sets the main provider, `DEEPSEEK_MODEL` changes the DeepSeek model, and `OPENROUTER_MODEL` fixes one free OpenRouter model. A static host without functions still runs everything else, and the dialog says that the assistant is not available.

**Tests**
- The server handler is tested with a stand-in client: the parameters of a request (model, *structured outputs*, *prompt caching*, *fallback*), the validation of a request, a refusal by the model, a cut-off answer, output that does not fit the schema, and the translation of API errors.
- The DeepSeek provider is tested with a stand-in for `fetch`: the content of a request (JSON mode, *thinking*, the order of messages for *context caching*), reading the answer and the token usage, properties that are filled in, the translation of HTTP error codes and `finish_reason`, and the choice of provider. No call with a real DeepSeek key has been made yet.
- The OpenRouter provider is tested with a stand-in for `fetch`: the schema of a suggestion and `require_parameters`, the refusal of paid models, the model chosen by the router and *cache* tokens, an error inside an answer with status 200, and the translation of error codes. No call with a real OpenRouter key has been made yet.
- The 13 questions of the NusaMart set run through the assistant with prepared suggestions that hold the reference expressions, and every value equals the answer calculated directly from the CSV files. The repair round is tested with a suggestion that filters "kopi" (coffee) in the wrong column.
- Playwright tests under the CSP of production with a stand-in for `/api/asisten`: the content of a request (without rows of data), a repair, a server error, the status of the host, adding a suggestion, *undo*, the choice of provider, the privacy note for DeepSeek, and the note on the daily limit of the free variant.
- The function is built and run in workerd with Wrangler (without `nodejs_compat`); requests to the DeepSeek API and OpenRouter with a false key are refused and become the error for a wrong key.
- The Vercel Function is built locally with `vercel build` and run in Node with a false OpenRouter key, with the same result. `src/hosting.test.ts` makes sure that the headers in `vercel.json` equal those in `public/_headers`, and that the imports of the Vercel function use the extension `.js`.
- The quality of the answers of a real model has not been evaluated automatically, because that needs an API key and costs money.

**Saving**: the report format stays at version 9.

### Phase 3D: forecasts with seasons (done)

Line and area charts can forecast the first *measure* after the last point (panel **Format** → **Analytics** → **Forecast**). The forecast is a dashed line with a band for the prediction interval, and the note below the chart names the model, how it was chosen, its accuracy against a simple comparison, its parameters and the result of the backtest. The rules are in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), assumptions 218 to 232, and [docs/DECISIONS.md](docs/DECISIONS.md), items 79 to 82 (in Indonesian).

**Methods that can be verified**
- Six families of ETS models with additive errors (Hyndman et al., 2008): *simple exponential smoothing*, Holt, damped Holt, seasonal without a trend, Holt-Winters, and damped Holt-Winters, each on the original scale and on the log scale (close to multiplicative seasons and trends), plus naive and seasonal naive for comparison: 14 candidates.
- The model is chosen by cross-validation with a *rolling origin*, outside the sample (up to five folds, with the same horizon as the forecast), by MASE on the original scale. In automatic mode, an ETS model is chosen only if its MASE is smaller than that of the naive models on the same folds.
- Prediction intervals of 80, 90, 95 or 99% with a closed formula (the forecast variance of class 1 in Hyndman et al.), or without an interval.
- **Backtest**: "ignore the last N points" trains the model without those N points, then compares the forecast with the actual values (MAE, MAPE, and how many actual values lie inside the interval).
- The recursion, the starting state, the forecast and the variance factors equal those of statsmodels 0.15.0 to 10⁻⁸ in 15 test cases, and the SSE after optimisation is never worse than that of statsmodels with the same limits.

**Settings**: periods ahead, season length (automatic from the axis: daily 7, weekly 52, hourly 24, monthly 12, quarterly 4), model (automatic or one family), scale (automatic, original, log), interval, and backtest. All of them can be undone.

**Axis**: dates, dates with a time, year-month text (`2024-01`), year-quarter text (`2024 K1`), year text, or numbers, with a fixed step and in rising order. Missing periods, an empty category, duplicate periods, a series cut off by the category limit, and BLANK values are given as the reason; NusaBI does not fill gaps by itself. The names of future periods have the same format as the data.

**Table view**: columns for the forecast and the interval limits, for the periods of the backtest and of the future, and a table that compares all candidates (status, MASE, MAE, RMSE, MAPE, parameters) and marks the model in use.

**Engine**: calculated in a Web Worker from the result of the chart's main query, so that filters, slicers, the *cross-filter* and *time intelligence* apply as in the chart. A daily series of 1,096 points with 14 candidates takes 164 ms (Node).

**Compared with the documentation of Tableau and Power BI** (checked on 18 December 2026 on the official pages *How Forecasting Works*, *Describe a Forecast* and *Forecast Options* at help.tableau.com, and *Use the Analytics pane in Power BI Desktop* at learn.microsoft.com):

| Subject | NusaBI | Tableau | Power BI |
|---|---|---|---|
| Method | Additive ETS on the original and the log scale, plus naive and seasonal naive | *Exponential smoothing*, also multiplicative models | Not named on the documentation page ("Predicts future values based on historical trends") |
| Choice of model | Cross-validation outside the sample (MASE), with the naive models as candidates | "The best of up to eight models"; the AIC of seasonal and non-seasonal models is compared; parameters are optimised on the one-step error inside the sample | Not mentioned |
| Quality measures shown | MASE, MAE, RMSE and MAPE per candidate from the cross-validation; backtest with the coverage of the interval | RMSE, MAE, MASE, MAPE and AIC in *Describe Forecast* (the sample behind them is not named) | Not mentioned |
| Interval | 80, 90, 95, 99%, or none | 90, 95, 99%, or your own value | *Confidence interval* (can be set) |
| Ignore the last points | Yes, with a comparison with the actual values | Yes ("Ignore last", 1 period by default) | Not mentioned on that page |
| Time axis | Dates (also daily), dates with a time, period text, or numbers with a fixed step | A date dimension or whole numbers; "Exact dates are invalid for forecasting" | "If you have time data in your data source" |
| Type of chart | Line and area | Not compared | "The forecasting feature is only available for line chart visuals" |

The columns for Tableau and Power BI hold only what those pages say; behaviour that is not documented is not compared. The Power BI page does not name its algorithm either, so this table does not judge the quality of its forecasts.

**Sample report**: the page **Peramalan** (forecasts) has monthly sales with a backtest on the last 3 months, transactions per quarter with an 80% interval, and daily transactions with a weekly season. **New open datasets**: CO2 at Mauna Loa (NOAA) and US retail electricity sales (EIA), with forecasts that are fixed in tests (see [Demo datasets](#demo-datasets)).

**Saving**: report format version 10; versions 1 to 9 still open with the same SQL and the same numbers.

### Phase 3E: the assistant that works in steps (done)

**Ask the assistant** now opens a conversation panel on the right of the canvas, and the assistant works as an agent: the model calls tools that NusaBI runs in the browser, reads the results, and goes on until the request is finished. In one turn the agent can read the structure of the report, make and change *measures*, add pages, add, change and delete charts, add and remove filters, and arrange a page. The next message continues the same conversation, so a request such as "sort that chart from the largest value" refers to the chart that was just made. The rules are in [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md), assumptions 233 to 245, and [docs/DECISIONS.md](docs/DECISIONS.md), items 83 to 87 (in Indonesian).

**The tools of the agent** (15)
- Reading: `get_report` (pages, charts with their id, position and fields, and filter cards), `get_model` (the latest summary of the model), `check_measure` (compiles an expression and gives the type of its result), `find_values` (whether a text value exists in a column, and its spelling in the data if it differs), and `query` (added-up results, only with permission).
- Changing: `create_measure`, `update_measure`, `delete_measure`, `add_page`, `add_visual` (17 types: card, KPI, bar, column, line, area, pie, scatter, table, matrix, slicer, waterfall, funnel, gauge, treemap, heatmap and insights), `update_visual` (title, fields, legend, data labels, sorting, stacking, forecast and the band for unusual values), `delete_visual`, `add_filter` (include, exclude, range, and Top/Bottom N, for the report, a page or one chart), `remove_filter`, and `arrange_page` (charts in rows with equal widths).

**Checks and control**
- The arguments of every tool are checked in the browser against its schema before the tool runs. A *measure* is compiled by the same compiler as in the editor, text values are looked up in the data, and the fields of a chart are checked against the wells of its type. A problem goes back to the model as the result of the tool, with the reason, and the model repairs it in the next step. No SQL from the model is ever run.
- Changing or deleting a *measure* that existed before the conversation, and deleting an existing chart or filter, waits for **Allow** or **Decline**. A refusal goes to the model as the result of the tool, and the action is not run. Changing an existing chart does not ask, because the change is visible on the canvas at once and can be undone.
- All changes of one turn are one *undo* step. **Stop** ends a turn halfway; the changes made so far stay and can be undone.
- One turn has at most 24 model steps. The panel shows the input tokens (with those read from the *cache*), the output tokens, the number of requests and the name of the model for the whole conversation.

**What is sent**: the messages of the user, the summary of the model as it was when the conversation started, the structure of the report when the agent calls `get_report`, and the result of every tool. Rows of data are not sent. Example values of text columns are sent only if the box is ticked (the rules of Phase 3C). Without permission for added-up results, the tool `query` is not offered, and the total of a *measure* is shown only to the user; the model is told that the value was not sent. The conversation lives only in the memory of the page and is not saved in the report, the browser or the server.

**Providers**: the Anthropic API uses *strict tool use* (arguments are guaranteed to fit the schema), *adaptive thinking* with progress notes between the calls, `effort` `medium`, and *prompt caching* of the instructions, the list of tools, the summary of the model and the conversation. The DeepSeek API and the free OpenRouter models use *function calling* in the format of Chat Completions with the same schemas; their arguments are not guaranteed to fit, so the check in the browser is the only guard. The content of a model message is sent back unchanged in the next step, also the *thinking* blocks of Anthropic and the `reasoning_content` of DeepSeek.

**Compared with the documentation of Tableau Agent and Copilot in Power BI** (checked on 18 December 2026 in *Explore Your Data with Tableau Agent* in the documentation of Tableau Cloud and *Create and Edit Power BI Reports with Copilot* at learn.microsoft.com):

| Subject | NusaBI 3E | Tableau Agent | Copilot in Power BI (report page) |
|---|---|---|---|
| What it can change | New pages, charts (17 types), *measures*, filters on three levels, and the layout, on any page in one turn | One worksheet: making a viz, *calculated fields*, filters and sorting; building a *dashboard* is listed as not supported yet, and the agent does not know other worksheets | Makes report pages, adds charts, changes the type or the fields of a chart, and deletes charts |
| Making and using a *measure* in one request | Yes: the *measure* is compiled first and then used by the chart in the same turn | Making a calculation and using it in the same step is listed as not supported yet | Not mentioned on that page |
| Format and interaction | Legend, data labels, sorting, stacking, forecast, band for unusual values, filters and slicers | Formatting a viz, reference lines, filter controls, parameters and *actions* are listed as not supported yet | "Copilot doesn't support styling or formatting changes" |
| Asks before it changes existing content | Yes, before it changes or deletes a *measure* and before it deletes a chart or filter that existed before the conversation | Not mentioned | Not mentioned |
| *Undo* | One turn of the agent is one *undo* step | The page names *Retry* and *Recreate* for a viz | "Use undo and redo to reverse recent Copilot actions" |
| Data sent to the model | Tables, columns and *measures*; example values and added-up results only with permission | Field metadata and up to 1,000 different text values when indexing; Tableau Cloud uses the Einstein Trust Layer | Not discussed on that page |
| Model provider | Anthropic API, DeepSeek API, or a free OpenRouter model, with the key of whoever runs the app | Tableau Cloud does not name its model; Tableau Server uses the LLM provider of the customer | Not discussed on that page |

The columns for Tableau and Copilot hold only what those two pages say. This table compares the documented tools and controls; the accuracy of the results has not been compared, because the answers of a real model in NusaBI have not been evaluated yet.

**Tests**
- `src/assistant/assistant.test.ts` (28 tests) runs the tools on the sample report in DuckDB: the 13 questions of the NusaMart set through `create_measure`, with the same values as the answers from the CSV files, the permission for added-up results and `query`, the check of text values ("kopi" in `Produk[kategori]` is found as "Kopi" in `Produk[subkategori]`), *measures* that other *measures* use, wrong wells, the layout, filters (include, exclude, range, date part, Top N on one chart), approvals, shortened tool results, and the strict schema. The loop of the agent is tested with prepared model steps: a whole page in five steps, tool errors that the model repairs, a refusal, a stop while waiting for approval, the step limit, and server and network errors; every request must contain the earlier request unchanged.
- `src/assistant/server/handler.test.ts` (25 tests) tests the parameters of the Anthropic API (beta, *thinking*, `effort`, strict tools, *cache* points, assistant content that is sent back, joined user messages), reading the model steps, the content of requests to DeepSeek and OpenRouter and their errors, and the validation of requests.
- `src/app/history.test.ts` tests the history groups: one turn becomes one *undo* and *redo* step.
- Playwright tests (5) under the CSP of production with a stand-in for `/api/asisten`: a whole page from six actions with the value Rp 3,2 M and the usage line, the new page selected, a request without added-up values when the permission is not given, *undo* and *redo* of one turn, an approval that is declined and then allowed, the result of `query` with permission, a conversation that starts again when a new report is made, the status of the host, the three providers, and the errors for an empty balance and the request limit.
- No call with a real API key has been made for the three providers, so the quality of the agent's decisions and the fit of the tool format with the free OpenRouter models have not been verified yet.

**Saving**: the report format stays at version 10; the agent makes only normal *measures*, pages, charts and filters.

### Phase 4: deeper analysis, data governance, SQL and files (done)

The content was chosen from what job ads in data work ask for most: statistical tests, data quality, governance, SQL, Python, and presentations.

**Analysis**
- **What makes the difference**: finds the groups whose result differs most from the rest, corrected for the number of comparisons, with the combinations that stand out.
- **Difference test (A/B)**: shares or averages with a confidence interval. If the difference is not clear yet, the visual says so and names the amount of data that is needed.
- **Step-by-step breakdown**: a number is taken apart one step at a time; the reader or the data chooses the next factor.
- **Similar groups**, **Cohorts**, and **Small charts side by side**.
- **Scenario slider** and **Sensitivity and target**: the reader moves an assumption, and NusaBI calculates which slider matters most and which value reaches the target.
- Reference lines on bar, column, line and area charts; a trend line on scatter charts.
- The *measure* functions MEDIAN, PERCENTILE.INC, STDEV and VAR, also in their row-by-row versions.

**Automatic explanations**
- Every type of chart gets one conclusion, calculated from the numbers on the screen, without a language model.
- **A walk through the page**: charts are shown one by one with their meaning, also for a presentation on the full screen.
- **Live numbers**: `{Name of a measure}` in a title or a text follows the filters, clicks, roles and sliders.
- Marks on the reading page show what can be clicked, and that the explanation is written at that moment.
- The explanation follows the kind of number: a sum is described as a part of the whole, an average or a ratio is compared with the overall number, and a moment in time with the point before it. The last sentence says how many other charts changed.
- While reading, the whole drawing area takes the click: a short bar, the name on its axis, and any month on a line. The chosen month is marked on the line.
- **Selections in other charts that change this one** is set for every chart (in Power BI: *Edit interactions*) and is also written into the Power BI project. A chart that always shows the same month no longer becomes empty because of a click in another chart.
- **Show everything and mark the selection**: bar and column charts can keep all their data when another chart is clicked, with the selected part as a dark bar inside and both numbers written out.
- Every *measure* can have its own text for a missing number, for example "not published".

**Reading on a phone and a tablet**
- The page becomes one column, and every chart is as tall as its content. No second layout for phones is needed.
- Every name and number stays readable: long names wrap over several lines, columns with long names are drawn as bars, months are shortened, and the number on a card shrinks until it fits.
- The text columns of a table share one column, so that the numbers are visible without scrolling. If there are more columns to the right, the edge fades and the name of the row stays in place.
- The title of the report scrolls away, and only the page tabs stay at the top. The bar or row that you tap is never covered by its explanation.
- `e2e/ponsel.spec.ts` opens every page of the sample report on a phone and on a tablet, and fails if a name, a number or a picture is cut off, or if the page jumps while it loads.

**On a weak network**
- A file that does not arrive is asked for again. If it still fails, the page says why and gives a button to try again; there is no empty page without an explanation.
- As soon as the first page of a report is on the screen, the code for the other pages and for the explanations has been fetched. From then on every tab and every click on a chart works without a connection.
- A published report with all its pages needs 15 files (53 before), and when a new version is published, the browser fetches only what has changed.
- `e2e/jaringan.spec.ts` refuses or breaks off the files one by one and checks what the reader sees.

**Data governance**
- Ten types of quality rules with examples of the rows that break them, and rules suggested from the data.
- A data dictionary (meaning, responsible person, status, confidentiality), the origin of a number from the file to the page, and documentation to download.
- Roles: see the report as a role sees it, and a separate file that does not hold the rows of other people.
- Compare two versions of a report: what was added, deleted and changed, with the formulas.

**SQL, Python and files**
- SQL on all tables, read only; the result is read automatically and can become a table of the model. The SQL of every chart can be seen.
- PowerPoint with real charts that can be edited, Excel with one sheet per chart, and a summary of a page as text.
- A Power BI project (`.pbip`): model, relationships, formulas, roles and pages.
- A dbt project for a daily refresh: raw data, the cleaning steps as SQL, every quality rule as a test, the value of every *measure*, documentation pages, and a GitHub Actions schedule that fails when a serious rule is broken.

**Tests**: `src/stats/stats.test.ts` compares the statistics with SciPy; `src/test/sampleReport4.test.ts` compares the page Analisis with numbers calculated separately in pandas; `src/govern/govern.test.ts`, `src/output/*.test.ts`, `src/lab/sql.test.ts` and `src/report/compare.test.ts` test the rest; `e2e/fase4.spec.ts` runs all of it in a browser under the CSP of production. The decisions are in [docs/DECISIONS.md](docs/DECISIONS.md), items 92 to 98 and 108 to 111 (in Indonesian).

**Report format version 16**; versions 1 to 15 still open.

### Phase 5: NusaBI for a team (done)

A small server in the folder [`server/`](server) adds what usually only paid products have. How to install it, its settings and the measured speeds are in [docs/SERVER.en.md](docs/SERVER.en.md).

**Data sources**
- Direct connections to PostgreSQL, MySQL, SQL Server, Oracle, SQLite, DuckDB, Snowflake, BigQuery and Databricks, and also folders with Excel, CSV, Parquet or JSON files, and files on the internet.
- **Import from a database** in the editor: choose a table or write a `SELECT`, look at the content, then use it in the report.

**People and rights**
- Accounts with a password, or the account of the company (Microsoft, Google, Okta and others) through *OpenID Connect*, with rights by group.
- Every role has its own data file on the server, so there is no way to find the rows of other people.

**New data every morning**
- A schedule per report. New data is used only if all important rules hold; otherwise the readers keep the last correct data.
- **Follow the source**: while somebody is reading, the data is read again as often as every minute, and the numbers on the open page change without a click.
- The history of updates, the last 20 versions of a report, and the number of readers.
- A message to Teams, Slack or email when something is wrong.

**Comments**
- Every reader can write beside a chart. A comment remembers the age of the data and the selections its writer saw, and by default only people who see the same rows can see it.

**Email**
- A daily summary by the rights of its reader, with PowerPoint or Excel if wanted, and a warning when a number passes a limit.

**Large data**
- The server does the calculations. With 100 million rows on a computer with 2 processors, an update takes 11.7 seconds, and a page that was calculated before opens at once.
- For very large tables, an update can read only the latest days. With 20 million rows in PostgreSQL, it went from 55.9 to about 7.5 seconds.

**Tests**: `server/tests/` runs everything against real databases in GitHub Actions, `e2e/server/` looks at it as a reader, an author and an administrator, and the Docker example runs until its email has arrived. The decisions are in [docs/DECISIONS.md](docs/DECISIONS.md), items 99 to 104 (in Indonesian).

**Report format version 17** (the source `database`); versions 1 to 16 still open.

### Known limits

- The Power BI project was checked with the library and the schemas of Microsoft, but has not been opened in Power BI Desktop yet. The SQL of the dbt project is written for DuckDB, so some functions need changes for another data warehouse.
- Without the server, NusaBI reads only files. With the server, data is copied from the database on a schedule (at most every five minutes); charts that ask the database at every click do not exist yet. Other limits are in [docs/SERVER.en.md](docs/SERVER.en.md#what-is-still-missing).
- Tested in Chromium and WebKit (the Playwright *build* for Linux). The real Safari on macOS and Firefox have not been tested.
- The automatic column names for CSV (`column14`, `Nilai_1`) still have another pattern than those for Excel (`Kolom 4`, `Nama (2)`) (finding T16, postponed).
- The import preview of a large CSV file is slower than before Phase 2E (about 5 seconds for 3 million rows, earlier less than 1 second), because the check for numbers such as `12.500` reads whole-number columns to the end of the file, so that no value there shifts without a warning.
- Cancelling the import of a large CSV file takes effect only after DuckDB has read the file (about 5 seconds for 3 million rows); no table is made.
- Added-up numbers above 2^53 are shown as approximate numbers (15 to 17 significant digits), as in Excel; Excel itself keeps only 15 significant digits in a number cell, so long IDs in Excel must be text.
- Windows-1252 CSV files are decoded on the main thread (memory about three times the size of the file); opening a report with very large data inside still decodes base64 on the main thread.
- The text layer of a PDF holds only what is text on the canvas (titles, cards, tables, matrices, slicers); labels inside charts are pictures.
- Forecasts use ETS with additive errors on the original or the log scale; purely multiplicative models, ARIMA, regression with other variables (weather, holidays) and double seasons (daily and yearly at once) do not exist yet. The interval assumes normal errors and does not include the uncertainty of the parameters.
- Forecasts exist only for line and area charts without a Legend (one series), with a fixed step on the axis; a series with gaps must be completed first (for example with a date table). On a short series the cross-validation may use only one fold, and the note says so.
- Anomaly detection and insights do not model seasons: a month that is always high (such as December) can be marked if it is far from the moving median around it. A mark means that the z-score passed the threshold; it is not a test of statistical significance.
- On daily series with many extreme values (rainfall, page views), the threshold 3.5 marks many points (for example 415 of 2,192 days of rain in Jakarta in the demo dataset). For such data use months or a higher threshold; the insight card still sorts by the largest z-score.
- Applying a template cannot be undone (the history is cleared, as when a report is opened). The steps of the template can be switched off in the editor, and *measures*, relationships and pages can be deleted one by one; save the report first if you may want to go back.
- One data table can be the source of only one table of a template, because the table is changed in place. Numbers stored as text are read with the automatic local format only if every value can be read; if there is a value such as "n/a", choose the number format in the matching dialog.
- The inventory template calculates the closing stock from the opening stock plus all movements; movements dated before the opening stock are not corrected.
- The assistant needs Cloudflare Pages Functions, Vercel Functions or the development server, and a key for the Anthropic API, the DeepSeek API or OpenRouter; without a key the panel only shows its status. Anthropic and DeepSeek cost money (DeepSeek has no free quota according to its price page); the OpenRouter variant is free but limited to 50 requests per day and account (1,000 if the account has ever bought credit for at least 10 US dollars). Every step of the agent uses one request, so a whole page can take five requests or more.
- The router of OpenRouter picks a free model at random for every step, so several models can work on one turn and the quality can vary between steps; the check in the browser still refuses wrong tool arguments. The quality has not been evaluated with a real key.
- DeepSeek and the OpenRouter models do not enforce the tool schemas, so arguments that do not fit are returned as errors more often and add steps, compared with the Anthropic API; the quality has not been evaluated with a real key.
- The agent cannot change the type of an existing chart (it deletes the chart and makes a new one, with approval if the chart existed before). It cannot change conditional formatting, bookmarks, navigation buttons, slicer groups, colours, tables, cleaning steps or relationships yet, and it cannot make a choropleth map. It does not read slicer selections and the *cross-filter*.
- Totals and the results of `query` are calculated over all data without the filters of the report, while a chart follows the filters of its page and the slicers, so the numbers can differ.
- The checks guarantee that a *measure* and a chart can be calculated, not that the result is what you meant. Look at the action log and the expression of the *measure*; one turn can be undone at once.
- The conversation starts again when the page is reloaded or another report is opened, and the summary of the model is not refreshed during a conversation (the agent reads changes through `get_model`). A very long conversation (more than 3 MiB or 600 messages) must be started again.
- Anomaly detection does not exist yet for bar and column charts, charts with a legend, and 100% area charts. The drivers of a change compare only two periods with values that follow each other (or the period chosen with "Explain" and the one before it), and that choice is not saved in the report or in a bookmark.

### Phase 3 (plan)

- **The assistant in everyday language**: done in Phase 3C, then became the agent of Phase 3E (see above); the next ideas are in the list for Phase 3E.
- **Unusual values and automatic insights**: done in Phase 3A (see above); the next ideas are in the list for Phase 3A.
- **Reading a report through a link**: a report (with its data inside if wanted) opens from a link in reading mode, still static and behind Cloudflare Access; where links are stored and how long they live will be designed together with sign-in.
- **Report templates**: done in Phase 3B (see above); the next ideas are in the list for Phase 3B.
- **Forecasts**: done in Phase 3D (see above); the next ideas are in the list for Phase 3D.
- A real sign-in is still planned as a phase of its own; at the moment Cloudflare Access limits who can open the app.

#### Ideas left from Phase 2

These were left out of Phase 2 on purpose and have no date; they are not findings of the field test and not part of Phase 2E.

- **Model**: relationships in both directions, *many-to-many*, and CROSSFILTER; a USERELATIONSHIP that makes a second filter path (refused with an error); the old Excel .xls (refused with a message that asks for .xlsx).
- **The *measure* language**: *context transition* over the rows of a fact table (for example `SUMX(Penjualan, [M])`), FILTER with a *measure* as a filter of CALCULATE, iteration over a date table function or ALLSELECTED, and nested iteration; variables that depend on the context inside a row expression, and table variables in another context; CALCULATETABLE over a whole table as a filter; the newest *Extension*/*Truncation* parameters of DATEADD; fiscal calendars based on weeks. All of these give a clear error, never a different number.
- **Cleaning data**: *merge* with *fuzzy* matching and the expansion of nested columns; splitting a column into rows; conditional columns with a form (they can already be written with IF); *undo* inside the editor.
- **Conditional formatting**: colours from a field value and rules based on percentiles; formatting of the key columns and rows of a matrix; formatting on pie, waterfall, funnel, treemap, heatmap, map and the area itself (now only the points of an area).
- **Navigation and filters**: bookmarks for one chart or a part, and groups of bookmarks; buttons with a web link and *drill-through*; filters by the value of a *measure* per row of a chart; Top N for a page or a report; the relative date "the next N periods" and weeks that start on Sunday; dragging a field into the filter panel; a slicer that works on a page without being shown; "Other" as the source of a *cross-filter*.
- **Charts**: maps with TopoJSON, another projection, moving and zooming, maps with points or bubbles, and drill between levels of areas (no online base map on purpose, because of the CSP and because no third party is used); the *Breakdown* well of the waterfall; colour bands on the gauge; rows and columns of a heatmap sorted by value.
- ***Undo***: imports and replaced data, slicer selections, and GeoJSON files.
- **Dependencies**: a *moderate* finding for `minimatch` in the lint tools (`eslint`, `typescript-eslint`) waits for a release that uses `minimatch` 11 (the reason is in [docs/DECISIONS.md](docs/DECISIONS.md), item 54).

#### Ideas left from Phase 3A

- A seasonal part (for example STL) in the expected value, so that a season that comes back every year is not marked as unusual.
- Anomaly detection for bar and column charts, and per series when the well Legend is filled.
- An explanation of an unusual value compared with the expected value (now compared with the period before).
- Insight cards as the source of a *cross-filter*, and a choice of "Explain" that is saved in bookmarks.

#### Ideas left from Phase 3B

- Templates made by the user: saving your own model and pages as a template that can be used again with the same matching dialog.
- One table of the user as the source of several tables of a template (for example one flat file with transactions and product attributes, without making the dimension from the facts).
- *Undo* for applying a template, which needs a copy of the physical DuckDB tables.
- More templates (for example HR, projects, customer service) and an opening stock per date in the inventory template.

#### Ideas left from Phase 3C

- An automatic evaluation with real calls to the Anthropic API, the DeepSeek API and the free OpenRouter models on the NusaMart question set, run only with approval because it costs money (except OpenRouter, which has a daily limit), plus questions that are ambiguous on purpose or outside the *measure* language. For DeepSeek, the first test also shows whether the API accepts *thinking mode* together with JSON mode; for OpenRouter, whether the router picks a model that supports `json_schema` and accepts `max_tokens` 16,000.
- A longer conversation and changes to existing charts, fields and filters: done in Phase 3E.
- A usage limit per user in the function (for example by the identity from Cloudflare Access), and other providers behind the same contract (the layer for providers has existed since DeepSeek was added, see [docs/DECISIONS.md](docs/DECISIONS.md), item 75).

#### Ideas left from Phase 3D

- Forecasts per series when the well Legend is filled, and for column charts.
- The seasonal part of the forecast model as the expected value of the anomaly detection (from the list for 3A), so that a month that is always high is not marked.
- Fully multiplicative ETS models and an information criterion (AICc) as a second way to choose a model; double seasons for hourly and daily data.
- Intervals from a *bootstrap* of the residuals, to compare with the closed formula, and forecasts on several levels whose sums agree.

#### Ideas left from Phase 3E

- An evaluation of the agent with real keys on tasks that can be checked automatically: the 13 NusaMart questions, building a page (the expected chart types, fields and filters), and requests that are ambiguous on purpose or outside the tools. For DeepSeek, the first test also shows whether the API accepts *thinking mode* with tool calls and the `reasoning_content` that is sent back; for OpenRouter, whether the router picks a model that supports tool calls.
- More tools: changing the type of a chart with its wells, conditional formatting, bookmarks, slicer groups, date tables, and cleaning steps, each with the same checks and approvals.
- Values that follow the page filters, slicers and *cross-filter* in `query` and in totals, and a check of the agent's charts with a picture of the canvas.
- Conversations saved with the report (optional), and a shorter form of long conversations (*compaction*), so that they need not start again.
- A usage limit per user in the server function (for example by the identity from Cloudflare Access).

## Screenshots

The pictures show the Indonesian screens; every screen also exists in English.

The page **Analisis** (Phase 4) shows which group makes the biggest difference for transactions above 1 million rupiah. The conclusion above the chart is calculated from its numbers, and the page title follows every click. Below it are the difference test between payment methods, the step-by-step breakdown, and the scenario slider.

![The page Analisis](docs/screenshots/analisis.jpg)

| Govern: quality rules with the rows that break them | The walk through a page, also for presentations |
|---|---|
| ![Data quality rules](docs/screenshots/kelola.jpg) | ![The walk through a page](docs/screenshots/panduan.jpg) |

NusaBI for a team (Phase 5):

| The list of reports, the age of their data, and the result of the checks | Import straight from a database |
|---|---|
| ![The list of reports on the server](docs/screenshots/server-daftar.jpg) | ![Import from a database](docs/screenshots/server-database.jpg) |

| People and the reports they may read | The history of updates, with the reason when something is wrong |
|---|---|
| ![People and rights](docs/screenshots/server-orang.jpg) | ![The history of updates](docs/screenshots/server-pembaruan.jpg) |

| Comments beside a chart | Publish, and follow the source while somebody is reading |
|---|---|
| ![Comments of readers](docs/screenshots/server-komentar.jpg) | ![Publish on the server](docs/screenshots/server-terbitkan.jpg) |

| Matrix and scatter chart (dark mode) | Model and measure editor |
|---|---|
| ![The product page in dark mode](docs/screenshots/produk-gelap.jpg) | ![The Model view](docs/screenshots/model.jpg) |

The page **Visual Lanjutan** (advanced charts): gauge, funnel, choropleth map, waterfall with subtotals per island, treemap, and heatmap.

![The page Visual Lanjutan](docs/screenshots/visual-lanjutan.jpg)

The page **Fungsi Lanjutan** (advanced functions): cards with *context transition*, VAR, USERELATIONSHIP and CALCULATETABLE; a chart of month names sorted by month number with conditional formatting (colour and pattern, explained below the chart); a table with ENDOFMONTH and NEXTMONTH.

![The page Fungsi Lanjutan](docs/screenshots/fungsi-lanjutan.jpg)

The page **Insight**: the visual Auto insights with cards for the latest period, the drivers of the change, unusual values with their method, and outliers; a monthly and a daily line chart with the band for the expected range and marks for unusual values.

![The page Insight](docs/screenshots/insight.jpg)

The page **Peramalan** (forecasts): monthly sales with a backtest on the last 3 months (the actual line goes on inside the band), transactions per quarter with an 80% interval, and daily transactions with a weekly season. The note below a chart names the chosen model, the number of folds of the cross-validation, the MASE against seasonal naive, the parameters, and the seasonal models that were left out because the series is too short. The panel **Format** → **Analytics** has the settings of the forecast.

![The page Peramalan](docs/screenshots/peramalan.jpg)

The template **Sales** with the sample data Online Retail II: cards, the monthly trend with the sales of last year, top products, and sales per region and per year (the charts per shop were skipped because there is no data about shops, and the charts beside them were widened). The matching dialog of the template **Finance**: the account table comes from the indicator table, the values of the category column are mapped to income and expenses, and the unit table is made from the transactions.

| A page made by the template Sales | The matching dialog of the template Finance |
|---|---|
| ![A page made by the template Sales](docs/screenshots/template-penjualan.jpg) | ![The matching dialog of the template Finance](docs/screenshots/template-pencocokan.jpg) |

The assistant panel on the sample report: the request "Make a summary page of the 2024 sales", the action log with the agent's progress notes (a new page, three new *measures* with the values calculated in the browser, five charts, and the arrangement of the page), the answer of the agent, and the button **Undo last turn**. The page **Penjualan 2024** (sales 2024) on the canvas has cards with Rp 3,2 M (3.2 billion rupiah), Rp 2,3 M and 3,282 transactions, a column chart per month and a bar chart per category; the category (Kosong), which means empty, comes from three transactions with the product code P099, which is missing in the product table on purpose. The panels Visualizations and Data are hidden while the assistant is open and can be opened from the bottom bar. The model steps in this picture are prepared steps (without an API key); the tools, checks, values and changes were run by NusaBI.

![The assistant panel](docs/screenshots/asisten.jpg)

## Documentation

The server guide exists in both languages. The other documents are in Indonesian.

- [docs/SERVER.en.md](docs/SERVER.en.md): NusaBI for a team, from trying it to installing it in the office.
- [docs/PANDUAN-PENGEMBANGAN.md](docs/PANDUAN-PENGEMBANGAN.md): summary of the project, commands, folders, code conventions.
- [docs/MEASURES.md](docs/MEASURES.md): reference of the measure language.
- [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md): assumptions that were made.
- [docs/DECISIONS.md](docs/DECISIONS.md): technical decisions and their reasons.
- [docs/DEPLOY.md](docs/DEPLOY.md): publishing on Cloudflare Pages with Cloudflare Access.
- [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md): publishing on Vercel, and the terms of the Hobby plan.
- [docs/TEMUAN-UJI-LAPANGAN.md](docs/TEMUAN-UJI-LAPANGAN.md): results of the automatic field test (import, model, *measures*, dashboards, saving and export, scale, browsers, resilience), run again with `npm run uji:lapangan`.

## Demo datasets

The folder [`datasets/`](datasets/README.md) collects datasets for demonstrations: data from earlier phases (sample report, import tests, field test), synthetic data for anomaly detection with its answer key, finance and inventory data for the templates, real data for the button **Try with sample data** (Online Retail II, the INDO-DAPOER budgets and the EIA petroleum stocks), questions and answers for the assistant, and open data from many fields: earthquakes (USGS), the weather of seven cities (Open-Meteo), development indicators of ASEAN (World Bank), CO2 emissions (Our World in Data), visits to Wikipedia articles, monthly CO2 in the air at Mauna Loa (NOAA), and US retail electricity sales by sector (EIA). Every dataset names its source, its licence and the steps of a demo, in Indonesian; tests import every CSV file through the app and check the example *measures*, unusual values and forecasts in its README. Example: the CO2 forecast with a backtest from January 2024 to December 2025 chooses Holt-Winters on the log scale (cross-validation MASE 0.28, seasonal naive 3.35), with a MAPE of 0.17% and 24 of 24 actual values inside the 95% interval; for retail electricity the chosen model is only slightly better than seasonal naive (MASE 1.02 against 1.03), and the note at the chart says exactly that.

## Sample dataset

`samples/` holds synthetic sales data of the invented shop chain "NusaMart" (less than 500 KB in total), the report `contoh-penjualan.nusabi.json`, and the sample GeoJSON `wilayah-sederhana.geojson`. `npm run samples` makes the same data every time. Three transactions use a product code that does not exist (P099) on purpose, to show the warning about missing partners.

| File | Content | Used in the sample report |
|---|---|---|
| `penjualan.csv` | 6,211 transactions, 2023 to 2024 | yes, with the calculated column `tanggal_lunas` (payment date: cash 0, QRIS 1, card 2, bank transfer 3 days later) and an inactive relationship to the calendar |
| `produk.csv` | 27 products | yes |
| `kalender.csv` | date table 2023 to 2024 (731 days) | yes, marked as a date table, with the calculated columns `periode_kuartal` and `tahun_bulan`, and `nama_bulan` sorted by `bulan` |
| `toko_mentah.csv` | 12 shops in a "dirty" version: empty rows, duplicate rows, extra spaces, city and province in one column | yes, cleaned in 5 steps into the table Toko |
| `target_bulanan.csv` | targets per shop in a wide format (one column per month) | yes, turned into the table Target with *unpivot* |
| `toko.csv`, `target.csv` | clean versions of the two tables above | reference for the tests and for reports of format version 1 |
| `wilayah-sederhana.geojson` | 7 rough polygons of the large islands, drawn by hand (not official map data, CC0) | yes, inside the report for the map per island |

The sample report also has the derived table **Ringkasan Produk** (from the sales: *group by* product, then *merge* with the products). Tests make sure that the cleaned tables Toko and Target equal `toko.csv` and `target.csv` row by row, and that the total of Ringkasan Produk equals the total of the sales.

The page **Format & Navigasi** shows conditional formatting (data bars, icons for the target reached, text rules, text colour scales, a matrix with a colour scale and subtotals), navigation buttons and three bookmarks. Tests make sure that the icon of every shop agrees with its ratio of sales to target, calculated directly, and that the bookmark "Elektronik 2024" gives the same numbers as a direct sum.

The page **Time Intelligence** uses *measures* for the year to date, the year to date of last year, growth of the year to date and on the year, a 3-month average, the share of the chart total, and the selected month. Tests compare every monthly number, the subtotals per year and the total of this page with direct sums from `penjualan.csv`.

The page **Filter & Interaksi** has a page filter for the current year (reference date 31 December 2024), a hidden and locked filter that removes the product code P099, a table with a Top 5 filter, a category slicer that works together with the one on the page Ringkasan, a pie of subcategories with "Other", a treemap of products with a 4% threshold for "Other", and the button and bookmark "Top 3 produk" that save a filter. The key columns of the sales and the helper *measures* of the gauge are hidden from the field panel. Tests compare the cards, the Top N (with ties), the slices and the value of "Other", and the effect of the shared slicer and the bookmark with direct sums from the CSV files.

The page **Visual Lanjutan** has a gauge of sales against the target, a funnel of transactions per payment method, a map of sales per island, a waterfall of the gap between sales and target per shop with subtotals per island, a treemap category → subcategory → product, and a heatmap month × category. Tests compare every step and the running total of the waterfall, the order and percentages of the funnel, the gauge, the values of the treemap (flat, nested, and after a drill), every cell of the heatmap, and the matching of the map with direct sums from the CSV files. The names "JAWA" and "kalimantan" in the GeoJSON differ from the data in their capital letters on purpose; Maluku and Papua appear as areas without data.

The page **Fungsi Lanjutan** (page filter 2024) has cards with the monthly average (*context transition*), the number of months above the average (VAR with iteration), sales by payment date (USERELATIONSHIP), and electronics transactions of 2 units or more (CALCULATETABLE); a column chart per month name (sorted by month number) with conditional formatting for strong and weak months; and a table with the share of a month in its year, the sales on the last day of the month (ENDOFMONTH) and the next month (NEXTMONTH). Tests compare every number, the order of the months and the conditional formatting with direct sums from the CSV files; December 2024 has no next month because January 2025 is outside the date table.

The page **Insight** has the visual Auto insights for total sales per month with the dimensions category, island, payment method and product; the same visual for the average per transaction per quarter (a measure that cannot be added up, 8 periods); line charts of monthly sales and daily transactions (a window of 7 days) with anomaly detection; and an island slicer. Tests compare every point, expected value, range, z-score, unusual value, large change, driver of a change (also "Explain" for December 2023 and the slicer Jawa), outlier, and the notes on short series and on differences that cannot be added up with direct sums from the CSV files and a separate reference program. In the sample data, December 2023 is marked as unusual in the monthly sales (z-score 5.72), and 22 December 2024 in the daily transactions.

The page **Peramalan** has monthly sales with a forecast for 6 months and a backtest on the last 3 months, transactions per quarter (axis text `2023 K1`) with an 80% interval, and daily transactions with a forecast for 28 days. Tests compare every series with direct sums from the CSV files, calculate the cross-validation MASE of the naive model again in a separate program, and calculate the MAE and the coverage of the interval in the backtest again from the actual values. In the sample data, the daily transactions are forecast with Holt-Winters on the log scale (MASE 0.89, seasonal naive 1.48); the monthly series has 21 points for training, too few for a seasonal ETS model (24 are needed), and the note at the chart says so.
