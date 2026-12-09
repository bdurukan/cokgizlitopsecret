# Configuration

Settings and data live in `~/.tauric/tradingagents/`, the configuration directory:

| Where                | What                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `config.json`        | the model, reasoning, provider settings and limits                            |
| `credentials.json`   | stored keys, readable only by you                                             |
| `chatgpt-auth.json`  | a ChatGPT sign-in, readable only by you                                       |
| `history.jsonl`      | the last questions asked in the terminal                                      |
| `agents/`, `skills/` | your own agents and skills (see [usage](usage.md#your-own-agents-and-skills)) |
| `sessions/`          | sessions                                                                      |
| `memory/`            | notes and recorded decisions                                                  |

`TRADINGAGENTS_HOME`, an absolute path, moves the whole directory. Skills shared between agent clients, in `~/.agents/skills/`, are read from there wherever the directory is.

A complete `config.json`:

```json
{
  "model": "anthropic/claude-sonnet-5-5",
  "reasoning": "high",
  "providers": {
    "openai-compatible": {
      "baseURL": "https://your-server/v1",
      "contextWindow": 131072
    }
  },
  "limits": { "question": { "time": "20m" } }
}
```

| Environment variable                                                                              | Sets                                                                               |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `TRADINGAGENTS_MODEL`                                                                             | the model, as `provider/id` (or the server's model, with `TRADINGAGENTS_BASE_URL`) |
| `TRADINGAGENTS_BASE_URL`                                                                          | an OpenAI-compatible server's address                                              |
| `TRADINGAGENTS_MODEL_API_KEY`                                                                     | that server's key                                                                  |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY` | a provider's key (see [models](models.md))                                         |
| `SEC_USER_AGENT`                                                                                  | the name SEC EDGAR is sent with each request, such as `Jane Doe jane@example.com`  |
| `FRED_API_KEY`                                                                                    | optional: adds FRED's own search to the built-in list of macro series              |
| `TRADINGAGENTS_HOME`                                                                              | one directory for configuration and data                                           |

Settings come from the command line first, then the environment, then `config.json`.

## Data sources

Every source is read from this computer, with no account and no key:

| Data                                                                    | Source                                              |
| ----------------------------------------------------------------------- | --------------------------------------------------- |
| quotes, daily and intraday bars (stocks, futures, FX, crypto, indices)  | Yahoo Finance                                       |
| profiles, analysts' estimates, earnings calendar, news, largest holders | Yahoo Finance                                       |
| splits and dividends, market views, instrument search                   | Yahoo Finance (rates in the market views from FRED) |
| technical indicators                                                    | computed here from Yahoo's daily bars               |
| statements, filings and their sections, insider trades, sector screens  | SEC EDGAR (XBRL company facts and frames, Form 4)   |
| macro series                                                            | FRED                                                |
| currency reference rates                                                | the ECB                                             |
| prediction-market odds                                                  | Polymarket                                          |

SEC EDGAR asks every client to name itself: set `SEC_USER_AGENT` to your name and e-mail address. Without it a generic name is sent, which EDGAR may refuse at busy times.
