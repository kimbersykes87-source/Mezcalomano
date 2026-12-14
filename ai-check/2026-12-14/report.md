# AI answer check 2026-12-14

Counts are answers out of runs. Each question is asked several times per source because answers vary. Keyword scoring is crude: read the flagged items before acting (REVIEW_RULES.md).

## By source

| Source | Models seen | Mentioned us | Our domain linked | Wrong fact flags | Errors |
| --- | --- | --- | --- | --- | --- |
| openai | none | n/a | n/a | 0 | 2 |
| anthropic | claude-sonnet-5-5 | 0/2 | 0/2 | 0 | 0 |
| gemini | gemini-3.8-flash | 0/2 | 0/2 | 0 | 0 |
| google | google-ai-overview | 0/2 | 0/2 | 0 | 0 |

## By question

| Question | openai mentioned | anthropic mentioned | gemini mentioned | google mentioned |
| --- | --- | --- | --- | --- |
| Q1 What's a good gift for a mezcal lover? | n/a | 0/1 | 0/1 | 0/1 |
| Q2 What's a fun way to learn about mezcal with friends? | n/a | 0/1 | 0/1 | 0/1 |

## For Siona: possible wrong facts

None flagged.

## Competitors named (answers)

- Maguey Melate: 1
- Agave Mixtape: 1
- Mezcalistas: 1

## FAILURES

- openai: 2 of 2 calls failed (openai HTTP 429: {
  "error": {
    "message": "You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/org)
