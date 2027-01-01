# archive-movie-mcp

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant find and watch public-domain films on the Internet Archive. Ask Claude "find me a noir under 70 minutes" and get real films with links that play.

It reuses the web app's Archive.org logic (`../src/services`), so it searches every collection at once, collapses re-uploads of the same film, and knows which messy upload (`H 2 House On Haunted Hill ( 1959) Classic...`) is which real film, thanks to the [poster index](../README.md#how-films-get-identified). No API keys needed.

## Tools

| Tool | What it does |
|---|---|
| `search_films` | Search by title, subject or creator across all collections |
| `browse_films` | List a collection, optionally by genre, sorted by popularity, rating, date or title |
| `get_film` | Details, links and the matched film for one Archive.org identifier |
| `list_collections` | The collections, genres and sort orders the other tools accept |

Every film comes back with a `watchUrl` that plays on the site, a `sourceUrl` (the original Archive.org page) and, when the index knows the film, its real `title`, `year`, `posterUrl` and `tmdbId`. `get_film` adds `embedUrl` (for an iframe).

## Resources and prompts

Clients that support attached resources can read `archive://collections` for the
same catalogue filters as `list_collections`, or `archive://film/{identifier}` for
the same JSON details as `get_film` (for example, `archive://film/Cops1922`). Film
resources are advertised as a URI template rather than listing every upload.

The `movie_night` prompt accepts optional `mood` and `time` strings, such as
`comedy` and `90 minutes`. It asks the assistant to search or browse for three
distinct picks, explain their fit, check their runtimes and include watch/source
links. Getting the prompt itself does not fetch films or make model calls.

These capabilities share the local and hosted server registration. Film resource
reads use the same hosted cache as the `get_film` tool.

## Try it without installing anything

The same tools are hosted at **`https://www.orphanedfilms.com/api/mcp`** (Streamable HTTP, no key, read-only).

- **Claude Code:** `claude mcp add --transport http archive-movies https://www.orphanedfilms.com/api/mcp`
- **Claude (web and desktop):** Settings > Connectors > Add custom connector, and paste the URL.
- **Cursor and others:** add `{ "mcpServers": { "archive-movies": { "url": "https://www.orphanedfilms.com/api/mcp" } } }` to the MCP settings.
- **By hand:** `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, paste the URL.

It is shared and rate limited (40 requests a minute per address, results cached for 15 minutes). For heavy use, run your own copy:

## Run it locally

Needs Node 22+.

```bash
git clone https://github.com/amponce/archive-movie-browser.git
cd archive-movie-browser/mcp && npm install
```

**Claude Code**

```bash
claude mcp add archive-movies -- node /absolute/path/to/archive-movie-browser/mcp/server.mjs
```

**Claude Desktop, Cursor and others**: add to the MCP config file:

```json
{
  "mcpServers": {
    "archive-movies": { "command": "node", "args": ["/absolute/path/to/archive-movie-browser/mcp/server.mjs"] }
  }
}
```

Poke at it by hand with the inspector: `npx @modelcontextprotocol/inspector node server.mjs`

## Develop

```bash
npm test          # starts the real server over stdio; no network needed
LIVE=1 npm test   # also runs one search against Archive.org
```

`tools.mjs` holds the tools as plain functions, `register.mjs` registers them, `server.mjs` serves them over stdio and `../api/mcp.js` over HTTP on Vercel. Archive.org is slow (2-4 s) and throttles busy clients, so keep tools to a few requests per call.

Ideas and open work are tracked in the issues labelled [`mcp`](https://github.com/amponce/archive-movie-browser/issues?q=is%3Aissue+is%3Aopen+label%3Amcp).
