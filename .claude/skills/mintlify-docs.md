# Skill: Mintlify Documentation

When writing or updating documentation for Mintlify, follow these conventions. This is the Kyberon standard documentation style.

## Kyberon Doc Style

All Kyberon projects share the same Mintlify foundation:
- **Theme:** `maple`
- **Config file:** `docs.json` (not `mint.json`)
- **Fonts:** Space Grotesk 700 (headings), Inter 400 (body)
- **Layout:** `sidenav`
- **Codeblocks:** `github-light` / `github-dark-dimmed`
- **Custom CSS:** `style.css` with wider content area, card hover effects, transparent pagination/footer

### Project Brand — Memproof

- **Primary color:** `#7C3AED`
- **Light color:** `#A78BFA`
- **Dark color:** `#6D28D9`
- **Background dark:** `#1A1A1F`
- **Dark border:** `#2d3033`
- **Primary RGB:** `124, 58, 237`
- **Light RGB:** `167, 139, 250`
- **Icon:** `shield-check` (Lucide)

## Project Structure

```
docs/
├── docs.json              # Site config (NOT mint.json)
├── favicon.svg
├── style.css
├── introduction.mdx
├── quickstart.mdx
├── logo/
│   ├── dark.svg
│   └── light.svg
├── images/
├── concepts/
├── api-reference/
│   ├── overview.mdx
│   ├── memproof-class.mdx
│   ├── models.mdx
│   ├── errors.mdx
│   └── config.mdx
└── guides/
```

## Navigation Pattern

Put Guides under the Documentation tab alongside Getting Started and Core Concepts. Only API Reference gets its own tab.

```
Documentation tab:
  Getting Started  -> introduction, quickstart
  Core Concepts    -> concept pages
  Guides           -> how-to guides

API Reference tab:
  API Reference    -> overview, class, models, errors, config
```

## MDX Page Format

Every MDX page starts with frontmatter:

```mdx
---
title: "Page Title"
description: "One-line description for SEO and navigation"
icon: "icon-name"
---
```

Always include `icon` in frontmatter. Always quote string values.

### Code Blocks — Dual SDK

For dual SDK docs, wrap Python and TypeScript in `<CodeGroup>`:

```mdx
<CodeGroup>
```python Python
# Python example
```

```typescript TypeScript
// TypeScript example
```
</CodeGroup>
```

### Callouts

```mdx
<Note>Informational note.</Note>
<Warning>Important warning.</Warning>
<Tip>Helpful tip.</Tip>
```

### Cards

Always use `cols={2}` and include `color` prop:

```mdx
<CardGroup cols={2}>
  <Card title="Feature" icon="icon-name" color="#7C3AED">
    Description.
  </Card>
</CardGroup>
```

### Images

Do NOT use `<Frame>` for SVG diagrams. Use:

```mdx
<img src="/images/diagram.svg" alt="Alt text" style={{ width: '100%', height: 'auto' }} />
```

## Writing Style

- **Concise** — one idea per paragraph, short sentences
- **Action-oriented** — start guides with what the reader will accomplish
- **Code-first** — show code before explaining it
- **Dual SDK** — always show both Python and TypeScript examples
- **Present tense** — "creates" not "will create"
- **Em dashes** — use `--` (double hyphen)

## Local Development

```bash
cd docs
npx mintlify dev
# Preview at http://localhost:3000
```

## Deployment

Mintlify auto-deploys from connected GitHub repo:
1. Go to dashboard.mintlify.com
2. Connect your GitHub repo
3. Set docs directory to `docs/`
4. Deploys on every push to main

## Common Mistakes to Avoid

- Do NOT use `<Frame>` for SVG diagrams
- Do NOT use `mint.json` — use `docs.json`
- Do NOT skip frontmatter — every page needs `title`, `description`, and `icon`
- Do NOT omit `color` prop on Cards
- Do NOT use relative links with .mdx extension
- Do NOT use `[data-theme="dark"]` in CSS — Mintlify maple uses `html.dark`
- Do NOT create separate Guides tab — put Guides under Documentation tab
