"""TOG Links Discord bot. Shared with the TOG Links website."""
from __future__ import annotations
import logging, os
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse
import aiohttp, discord
from discord import app_commands
from discord.ext import commands
from dotenv import load_dotenv

load_dotenv()
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("tog-links")
DISCORD_TOKEN = os.getenv("DISCORD_BOT_TOKEN", "").strip()
SUPABASE_FUNCTION_URL = os.getenv("SUPABASE_FUNCTION_URL", "").strip().rstrip("/")
BOT_API_KEY = os.getenv("TOG_LINKS_BOT_API_KEY", "").strip()
TOG_LINKS_SITE_URL = os.getenv("TOG_LINKS_SITE_URL", "https://thatoneguy-67.github.io/web/").strip()
ALLOWED_USER_IDS = {int(v.strip()) for v in os.getenv("ALLOWED_USER_IDS", "").split(",") if v.strip().isdigit()}
TEST_GUILD_ID = os.getenv("TEST_GUILD_ID", "").strip()
if not DISCORD_TOKEN: raise SystemExit("Missing DISCORD_BOT_TOKEN in .env.")
if not SUPABASE_FUNCTION_URL: raise SystemExit("Missing SUPABASE_FUNCTION_URL in .env.")
if not BOT_API_KEY: raise SystemExit("Missing TOG_LINKS_BOT_API_KEY in .env.")
if not ALLOWED_USER_IDS: raise SystemExit("Set ALLOWED_USER_IDS to your Discord user ID. Bot is locked by default.")

SITE_NAMES = {
    "youtube.com": "YouTube", "youtu.be": "YouTube", "roblox.com": "Roblox",
    "discord.com": "Discord", "discord.gg": "Discord", "github.com": "GitHub",
    "google.com": "Google", "docs.google.com": "Google Docs",
    "drive.google.com": "Google Drive", "tiktok.com": "TikTok", "twitch.tv": "Twitch",
    "spotify.com": "Spotify", "reddit.com": "Reddit", "wikipedia.org": "Wikipedia",
    "netflix.com": "Netflix", "x.com": "X", "twitter.com": "X",
    "microsoft.com": "Microsoft", "apple.com": "Apple",
}

def site_title(link: dict[str, Any]) -> str:
    saved = link.get("site_title")
    if isinstance(saved, str) and saved.strip():
        return discord.utils.escape_mentions(discord.utils.escape_markdown(saved.strip()[:100]))
    host = (urlparse(str(link.get("destination_url") or "")).hostname or "").lower().removeprefix("www.")
    if not host: return "Unknown website"
    if host in SITE_NAMES: return SITE_NAMES[host]
    parts = host.split(".")
    label = parts[-2] if len(parts) > 1 else parts[0]
    return label.replace("-", " ").replace("_", " ").title() or "Website"

def short_link_url(link: dict[str, Any]) -> str:
    candidate = str(link.get("short_url") or "").strip()
    parsed = urlparse(candidate)
    if parsed.scheme == "https" and parsed.netloc: return candidate
    return f"{TOG_LINKS_SITE_URL.rstrip('/')}/?go={link.get('code', '')}"

def expiry_label(value: Any) -> str:
    if not value: return "No expiry"
    try:
        date = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if date.tzinfo is None: date = date.replace(tzinfo=timezone.utc)
        if date <= datetime.now(timezone.utc): return "Expired"
        return f"Expires {discord.utils.format_dt(date, style='R')}"
    except (TypeError, ValueError): return "Expiry unknown"

def link_status(link: dict[str, Any]) -> str:
    if expiry_label(link.get("expires_at")) == "Expired": return "Expired"
    return str(link.get("provider_status") or "active").title()

def link_embed(links: list[dict[str, Any]], page: int = 1, total_pages: int = 1, total: int | None = None, title: str = "TOG Links") -> discord.Embed:
    embed = discord.Embed(title=title, description="Links sync with the TOG Links website. Destination addresses are hidden here.", colour=discord.Colour.blurple())
    if not links: embed.description = "There are no links on this page."
    for i, link in enumerate(links, start=1):
        value = f"[Open TOG link]({short_link_url(link)})\nCode: {link.get('code', 'unknown')} · {int(link.get('click_count') or 0):,} clicks · {link_status(link)}"
        embed.add_field(name=f"{i}. {site_title(link)}", value=value, inline=False)
    total_text = f"{total:,} total links" if total is not None else f"{len(links)} links"
    embed.set_footer(text=f"{total_text} · Page {page}/{max(total_pages, 1)}")
    return embed

def link_details_embed(link: dict[str, Any]) -> discord.Embed:
    embed = discord.Embed(title=site_title(link), description=f"[Open TOG link]({short_link_url(link)})", colour=discord.Colour.blurple())
    embed.add_field(name="Code", value=str(link.get("code") or "unknown"), inline=True)
    embed.add_field(name="Clicks", value=f"{int(link.get('click_count') or 0):,}", inline=True)
    embed.add_field(name="Status", value=link_status(link), inline=True)
    embed.add_field(name="Created", value=str(link.get("created_at") or "Unknown")[:32], inline=True)
    embed.add_field(name="Last click", value=str(link.get("last_clicked_at") or "Never")[:32], inline=True)
    embed.add_field(name="Expiry", value=expiry_label(link.get("expires_at")), inline=True)
    embed.add_field(name="Created from", value=str(link.get("created_via") or "unknown").title(), inline=True)
    return embed


def linklist_embed(
    links: list[dict[str, Any]],
    page: int = 1,
    total_pages: int = 1,
    title_query: str | None = None,
) -> discord.Embed:
    description = (
        f"Showing sites matching **{discord.utils.escape_markdown(title_query)}**."
        if title_query else "Browse the available sites below."
    )
    if not links:
        description = (
            f"No sites matched **{discord.utils.escape_markdown(title_query)}**."
            if title_query else "There are no links to show right now."
        )

    embed = discord.Embed(
        title="TOG LINKS",
        description=description,
        colour=discord.Colour.from_rgb(35, 39, 48),
    )
    if links:
        entries = [
            f"↗  **[{site_title(link)}]({short_link_url(link)})**"
            for link in links
        ]
        embed.description += "\n\n" + "\n\n".join(entries)

    embed.set_footer(text=f"Page {page} of {max(total_pages, 1)}")
    return embed


class TOGLinksBot(commands.Bot):
    def __init__(self):
        super().__init__(command_prefix="!", intents=discord.Intents.none())
        self.http_session: aiohttp.ClientSession | None = None
    async def setup_hook(self):
        self.http_session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25))
        if TEST_GUILD_ID.isdigit():
            guild = discord.Object(id=int(TEST_GUILD_ID))
            self.tree.copy_global_to(guild=guild)
            synced = await self.tree.sync(guild=guild)
            log.info("Synced %s commands to test guild %s", len(synced), TEST_GUILD_ID)
        else:
            synced = await self.tree.sync()
            log.info("Synced %s global commands", len(synced))
    async def close(self):
        if self.http_session and not self.http_session.closed: await self.http_session.close()
        await super().close()
    async def api(self, action: str, **payload: Any) -> dict[str, Any]:
        if self.http_session is None: raise RuntimeError("Bot HTTP session is not ready.")
        headers = {"Content-Type": "application/json", "x-tog-links-bot-key": BOT_API_KEY}
        async with self.http_session.post(SUPABASE_FUNCTION_URL, json={"action": action, **payload}, headers=headers) as response:
            try: data = await response.json(content_type=None)
            except (aiohttp.ContentTypeError, ValueError): data = {"error": f"Link service returned HTTP {response.status}."}
            if response.status >= 400:
                message = str(data.get("error", f"Link service error ({response.status})."))
                if data.get("code"): message += " [database code: " + str(data.get("code")) + "]"
                raise RuntimeError(message)
            if not isinstance(data, dict): raise RuntimeError("Unexpected response from the link service.")
            return data

bot = TOGLinksBot()

def is_allowed(interaction: discord.Interaction) -> bool:
    return interaction.user.id in ALLOWED_USER_IDS

async def deny(interaction: discord.Interaction) -> None:
    msg = "You are not allowlisted to use TOG Links."
    if interaction.response.is_done(): await interaction.followup.send(msg, ephemeral=True)
    else: await interaction.response.send_message(msg, ephemeral=True)

async def create_links_response(interaction: discord.Interaction, url: str, permission_confirmed: bool, count: int, title: str | None):
    if not is_allowed(interaction): await deny(interaction); return
    if not permission_confirmed:
        await interaction.response.send_message("Confirm that you own this website or have permission to embed it.", ephemeral=True)
        return
    title = title.strip()[:100] if title and title.strip() else None
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_create", destinationUrl=url, count=count, siteTitle=title, permissionConfirmed=True)
        items = result.get("links", [])
        if not items: raise RuntimeError("The service did not return any links.")
        await interaction.followup.send(embed=link_embed(items, total=len(items), title="TOG Links created"), ephemeral=True)
    except Exception as exc:
        log.warning("Create failed: %s", exc)
        await interaction.followup.send(f"Could not create the link: {exc}", ephemeral=True)

class LinksPagerView(discord.ui.View):
    def __init__(self, owner_id: int, page: int, total_pages: int, title_query: str | None = None, public: bool = False):
        super().__init__(timeout=180)
        self.owner_id, self.page, self.total_pages = owner_id, page, max(1, total_pages)
        self.title_query = title_query
        self.public = public
        self.previous_button.disabled = page <= 1
        self.next_button.disabled = page >= self.total_pages
    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        if self.public:
            return True
        if interaction.user.id != self.owner_id:
            await interaction.response.send_message("Only the person who opened this list can change its page.", ephemeral=True)
            return False
        return True
    async def change_page(self, interaction: discord.Interaction, new_page: int):
        await interaction.response.defer()
        try:
            result = await bot.api("bot_list", page=new_page, titleQuery=self.title_query)
            self.page = int(result.get("page", new_page))
            self.total_pages = max(1, int(result.get("totalPages", 1)))
            self.previous_button.disabled = self.page <= 1
            self.next_button.disabled = self.page >= self.total_pages
            if self.public:
                embed = linklist_embed(result.get("links", []), self.page, self.total_pages, self.title_query)
            else:
                embed = link_embed(result.get("links", []), self.page, self.total_pages, int(result.get("total", 0)))
            await interaction.edit_original_response(embed=embed, view=self)
        except Exception as exc:
            log.warning("List refresh failed: %s", exc)
            await interaction.followup.send(f"Could not load that page: {exc}", ephemeral=True)
    @discord.ui.button(label="Previous", style=discord.ButtonStyle.secondary)
    async def previous_button(self, interaction: discord.Interaction, button: discord.ui.Button):
        await self.change_page(interaction, max(1, self.page - 1))
    @discord.ui.button(label="Next", style=discord.ButtonStyle.primary)
    async def next_button(self, interaction: discord.Interaction, button: discord.ui.Button):
        await self.change_page(interaction, min(self.total_pages, self.page + 1))

class DeleteLinkView(discord.ui.View):
    def __init__(self, owner_id: int, code: str):
        super().__init__(timeout=60)
        self.owner_id, self.code = owner_id, code
    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        if interaction.user.id != self.owner_id:
            await interaction.response.send_message("Only the person who requested this deletion can confirm it.", ephemeral=True)
            return False
        return True
    @discord.ui.button(label="Delete link", style=discord.ButtonStyle.danger)
    async def confirm_delete(self, interaction: discord.Interaction, button: discord.ui.Button):
        await interaction.response.defer()
        try:
            await bot.api("bot_delete", code=self.code)
            await interaction.edit_original_response(content=f"Deleted TOG link {self.code}. It has also been removed from the website.", embed=None, view=None)
        except Exception as exc:
            log.warning("Delete failed: %s", exc)
            await interaction.edit_original_response(content=f"Could not delete that link: {exc}", embed=None, view=None)
    @discord.ui.button(label="Cancel", style=discord.ButtonStyle.secondary)
    async def cancel_delete(self, interaction: discord.Interaction, button: discord.ui.Button):
        await interaction.response.edit_message(content="Deletion cancelled.", embed=None, view=None)

@bot.event
async def on_ready():
    log.info("TOG Links online as %s (%s)", bot.user, bot.user.id if bot.user else "unknown")

@bot.tree.command(name="shorten", description="Create a TOG embedded link")
@app_commands.describe(url="Website URL to embed", permission_confirmed="Confirm you own or have permission to embed this site", count="How many links to create (1–20)", site_title="Friendly name shown in link lists, e.g. YouTube")
async def shorten(interaction: discord.Interaction, url: str, permission_confirmed: bool, count: app_commands.Range[int, 1, 20] = 1, site_title: str | None = None):
    await create_links_response(interaction, url, permission_confirmed, count, site_title)

@bot.tree.command(name="create_link", description="Create a TOG link for a site you may embed")
@app_commands.describe(url="Website URL to embed", permission_confirmed="Confirm you own or have permission to embed this site", count="How many links to create (1–20)", site_title="Friendly name shown in link lists, e.g. YouTube")
async def create_link(interaction: discord.Interaction, url: str, permission_confirmed: bool, count: app_commands.Range[int, 1, 20] = 1, site_title: str | None = None):
    await create_links_response(interaction, url, permission_confirmed, count, site_title)

@bot.tree.command(name="links", description="List every TOG link, with pages")
@app_commands.describe(page="Page number (10 links per page)")
async def links(interaction: discord.Interaction, page: app_commands.Range[int, 1, 10000] = 1):
    if not is_allowed(interaction): await deny(interaction); return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_list", page=page)
        current = int(result.get("page", page))
        total_pages = max(1, int(result.get("totalPages", 1)))
        view = LinksPagerView(interaction.user.id, current, total_pages) if total_pages > 1 else None
        send_options = {
            "embed": link_embed(result.get("links", []), current, total_pages, int(result.get("total", 0))),
            "ephemeral": True,
        }
        if view is not None:
            send_options["view"] = view
        await interaction.followup.send(**send_options)
    except Exception as exc:
        log.warning("List failed: %s", exc)
        await interaction.followup.send(f"Could not load links: {exc}", ephemeral=True)

@bot.tree.command(name="linklist", description="Post a clean, public list of TOG links")
@app_commands.describe(
    title="Only show titles containing this text, e.g. TOG",
    page="Page number (10 links per page)",
)
async def linklist(
    interaction: discord.Interaction,
    title: str | None = None,
    page: app_commands.Range[int, 1, 10000] = 1,
) -> None:
    if not is_allowed(interaction):
        await deny(interaction)
        return
    clean_title = title.strip()[:80] if title and title.strip() else None
    await interaction.response.defer(thinking=True)
    try:
        result = await bot.api("bot_list", page=page, titleQuery=clean_title)
        current = int(result.get("page", page))
        total_pages = max(1, int(result.get("totalPages", 1)))
        view = (
            LinksPagerView(
                interaction.user.id, current, total_pages,
                title_query=clean_title, public=True,
            )
            if total_pages > 1 else None
        )
        send_options = {
            "embed": linklist_embed(
                result.get("links", []), current, total_pages, clean_title,
            ),
        }
        if view is not None:
            send_options["view"] = view
        await interaction.followup.send(**send_options)
    except Exception as exc:
        log.warning("Linklist failed: %s", exc)
        await interaction.followup.send(
            f"Could not load links: {exc}", ephemeral=True
        )


@bot.tree.command(name="link_info", description="Show details for one TOG link")
@app_commands.describe(code="The random code from the TOG link")
async def link_info(interaction: discord.Interaction, code: str):
    if not is_allowed(interaction): await deny(interaction); return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_get", code=code.strip())
        if not result.get("link"): raise RuntimeError("That link could not be found.")
        await interaction.followup.send(embed=link_details_embed(result["link"]), ephemeral=True)
    except Exception as exc:
        log.warning("Link info failed: %s", exc)
        await interaction.followup.send(f"Could not load that link: {exc}", ephemeral=True)

@bot.tree.command(name="edit_link", description="Change a TOG link's destination or display title")
@app_commands.describe(code="The random code from the TOG link", new_url="New destination URL (requires permission confirmation)", site_title="New display title, e.g. YouTube", clear_site_title="Clear the saved title and use the site's domain name", permission_confirmed="Confirm you own or have permission to embed the new destination")
async def edit_link(interaction: discord.Interaction, code: str, new_url: str | None = None, site_title: str | None = None, clear_site_title: bool = False, permission_confirmed: bool = False):
    if not is_allowed(interaction): await deny(interaction); return
    if new_url is None and site_title is None and not clear_site_title:
        await interaction.response.send_message("Provide a new URL, a new site title, or set clear_site_title to true.", ephemeral=True); return
    if site_title is not None and clear_site_title:
        await interaction.response.send_message("Choose a new site title or clear the title, not both.", ephemeral=True); return
    if new_url is not None and not permission_confirmed:
        await interaction.response.send_message("Confirm that you own the new website or have permission to embed it.", ephemeral=True); return
    payload: dict[str, Any] = {"code": code.strip()}
    if new_url is not None: payload.update(destinationUrl=new_url, permissionConfirmed=True)
    if site_title is not None: payload["siteTitle"] = site_title
    elif clear_site_title: payload["siteTitle"] = None
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_update", **payload)
        if not result.get("link"): raise RuntimeError("The link service did not return the updated link.")
        await interaction.followup.send("Updated the link. The website now has the same changes.", embed=link_details_embed(result["link"]), ephemeral=True)
    except Exception as exc:
        log.warning("Edit failed: %s", exc)
        await interaction.followup.send(f"Could not update that link: {exc}", ephemeral=True)

@bot.tree.command(name="set_link_expiry", description="Set when a TOG link expires")
@app_commands.describe(code="The random code from the TOG link", days="Expire after this many days (1–365)")
async def set_link_expiry(interaction: discord.Interaction, code: str, days: app_commands.Range[int, 1, 365]):
    if not is_allowed(interaction): await deny(interaction); return
    expiry = datetime.now(timezone.utc) + timedelta(days=days)
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_update", code=code.strip(), expiresAt=expiry.isoformat())
        await interaction.followup.send("Expiry updated for the website and Discord.", embed=link_details_embed(result["link"]), ephemeral=True)
    except Exception as exc:
        log.warning("Expiry update failed: %s", exc)
        await interaction.followup.send(f"Could not update expiry: {exc}", ephemeral=True)

@bot.tree.command(name="clear_link_expiry", description="Make a TOG link never expire")
@app_commands.describe(code="The random code from the TOG link")
async def clear_link_expiry(interaction: discord.Interaction, code: str):
    if not is_allowed(interaction): await deny(interaction); return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_update", code=code.strip(), expiresAt=None)
        await interaction.followup.send("This link no longer has an expiry date.", embed=link_details_embed(result["link"]), ephemeral=True)
    except Exception as exc:
        log.warning("Clear expiry failed: %s", exc)
        await interaction.followup.send(f"Could not clear expiry: {exc}", ephemeral=True)

@bot.tree.command(name="refresh_link_pages", description="Update existing TOG link pages with the hide/show control")
async def refresh_link_pages(interaction: discord.Interaction) -> None:
    if not is_allowed(interaction):
        await deny(interaction)
        return
    await interaction.response.defer(thinking=True, ephemeral=True)
    try:
        result = await bot.api("bot_refresh_workers")
        updated = int(result.get("updated", 0))
        total = int(result.get("total", 0))
        failed = result.get("failed", [])
        message = f"Updated {updated} of {total} existing TOG link pages."
        if failed:
            message += "\n\nSome links could not be updated:\n" + "\n".join(
                f"• `{item.get('code', 'unknown')}` — {item.get('error', 'Unknown error')}"
                for item in failed[:8]
            )
            if len(failed) > 8:
                message += f"\n…and {len(failed) - 8} more."
        await interaction.followup.send(message, ephemeral=True)
    except Exception as exc:
        log.warning("Worker refresh failed: %s", exc)
        await interaction.followup.send(f"Could not refresh existing pages: {exc}", ephemeral=True)

@bot.tree.command(name="delete_link", description="Delete a TOG link by its random code")
@app_commands.describe(code="The random code from the TOG link")
async def delete_link(interaction: discord.Interaction, code: str):
    if not is_allowed(interaction): await deny(interaction); return
    clean_code = code.strip()
    await interaction.response.send_message(
        f"Are you sure you want to delete TOG link {clean_code}? Anyone using it will lose access.",
        view=DeleteLinkView(interaction.user.id, clean_code), ephemeral=True,
    )

if __name__ == "__main__":
    bot.run(DISCORD_TOKEN, log_handler=None)
