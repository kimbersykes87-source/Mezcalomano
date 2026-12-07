# Shopify theme restyle (October 2026)

Copies of the files Claude wrote to the Shopify theme **"Origin, Showcase 2026-10"**
(theme ID 189745529056, a duplicate of the live Origin theme 157010526432). Shopify is the
source of truth; these are kept here for history and to rebuild the theme if needed.

| File here | Theme file |
| --- | --- |
| `mezcalomano.css` | `assets/mezcalomano.css` |
| `header-group.json` | `sections/header-group.json` (adds the `mm-styles` custom liquid section that loads Open Sans and `mezcalomano.css`, the new announcement text, no selectors or account icon) |
| `footer-group.json` | `sections/footer-group.json` ("Spot your next agave crush", no Follow on Shop or selectors) |
| `product.json` | `templates/product.json` (eyebrow, lede and key points, "When it lands" box; related products removed; pack picker block added 2026-11-10) |
| `mm-pack-picker.liquid` | `snippets/mm-pack-picker.liquid` (1 deck, 2-pack, 5-pack picker that links the three products) |
| `product.press-friends-and-family.json` | `templates/product.press-friends-and-family.json` (press and friends price product) |

The last three were copied on 2026-12-07 from the live theme "Giveaway entry gate 2026-11-16"
(theme ID 190390206688), with Shopify's auto-generated comment header removed.

`config/settings_data.json` and `layout/theme.liquid` were not changed; radius and color
settings are overridden in the CSS. The Cloudflare analytics line in `layout/theme.liquid`
came across with the duplicate. Plan: Claude Docs "Shopify Shop Restyle Plan".
