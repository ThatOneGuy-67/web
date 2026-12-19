# TOG Links Discord bot

The bot manages the same short links shown in TOG's website. Changes made in Discord are saved to the shared Supabase project, so the website sees them too.

## Commands

| Command | What it does |
| --- | --- |
| `/links` | Show all links, 10 per page. |
| `/linklist` | Publicly post a clean list of links, optionally filtered by title. |
| `/shorten` | Create one or more links. |
| `/create_link` | Another create command. |
| `/link_info` | Show details for a link code. |
| `/edit_link` | Change a link's destination or display title. |
| `/set_link_expiry` | Set an expiry in days. |
| `/clear_link_expiry` | Remove a link's expiry. |
| `/delete_link` | Delete a link after confirmation. |
| `/refresh_link_pages` | Update existing Cloudflare Workers to the clean full-screen embedded-site layout. |

### Examples

- `/linklist` — all links.
- `/linklist title:TOG` — only links whose saved title or destination contains “TOG”.
- `/shorten url:https://example.com permission_confirmed:true site_title:Example` — create a link with a display title.
- `/edit_link code:xxxxxxxxxx site_title:TOG` — change the display title.
- `/delete_link code:xxxxxxxxxx` — opens a confirmation button.

The `/linklist` command posts publicly so everyone in the channel can see it. Entries are numbered, and each site title is the clickable link. It leaves out link codes, click counts, and status labels. Only allowlisted users can run the command. If there are multiple pages, anyone viewing the public post can use the page buttons.

## Configuration

Keep secrets in your local `.env` file only. Never commit or share that file.

Required values: `DISCORD_BOT_TOKEN`, `SUPABASE_FUNCTION_URL`, `TOG_LINKS_BOT_API_KEY`, and `ALLOWED_USER_IDS`.

Optional values: `TEST_GUILD_ID`, `TOG_LINKS_SITE_URL`, and `LOG_LEVEL`.

## Run

```powershell
py -m pip install -r requirements.txt
py tog_links_bot.py
```

Restart the bot after updating the code so Discord receives the latest slash-command definitions.
