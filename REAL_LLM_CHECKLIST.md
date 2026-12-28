# What is needed to test with real LLMs

State: 28 December 2026. Nothing here was done yet. The app still uses only the fake server, and the worker has no internet.

## 1. What the owner provides

| # | What | Details |
|---|---|---|
| 1 | An OpenRouter account with credit | 10 US dollars is enough for a first test. See the costs below. |
| 2 | Two keys | One for each judge, so each can be stopped alone. Set a credit limit on each key at OpenRouter, for example 5 dollars. |
| 3 | The keys in `.env` | Enter them yourself as `JUDGE_A_API_KEY=` and `JUDGE_B_API_KEY=`. Never in the chat, in code or in a commit. |
| 4 | Privacy settings at OpenRouter | Turn off prompt logging, and turn off providers that train on or keep prompts. |
| 5 | Permission to send code outside | The teams or Calibo must agree that submitted code goes to OpenRouter and its providers. Start with projects that you own. |
| 6 | Past projects with human scores | At least 10, with the rubric they were marked with, and the total from 0 to 100 that people gave. |
| 7 | A clear yes in the chat | With the largest amount that the first test may cost. |

## 2. What the developer changes after that yes

1. **`docker-compose.yml`**: pass `LLM_MODE`, both `JUDGE_*_URL` values and, only to the worker, both keys. Today they are left out on purpose.
2. **Internet for the worker, to OpenRouter only**: a small proxy that allows `openrouter.ai` on port 443 and nothing else. The worker opens files from strangers, so it must not get free internet access. The judge client has to use this proxy.
3. **A price limit in every request**: providers ask very different prices for the same model (see below). Without a limit, OpenRouter could choose one that costs more than our estimate, and the budget would stop too late. The app must also save the real cost that OpenRouter reports, not only its own calculation.
4. **Check the answer length**: Judge A also counts its thinking as output. If answers are cut off, `JUDGE_MAX_OUTPUT_TOKENS` (now 8,000) must be higher, which also costs more.
5. Run all tests again, then one single project before anything else.

## 3. Values in `.env` for the first test

```
LLM_MODE=live
JUDGE_A_MODEL=openai/gpt-oss-120b
JUDGE_A_URL=https://openrouter.ai/api/v1
JUDGE_A_API_KEY=
JUDGE_B_MODEL=qwen/qwen3-235b-a22b-2507
JUDGE_B_URL=https://openrouter.ai/api/v1
JUDGE_B_API_KEY=
```

- `LLM_MODE=live` is for exactly these two judges. Only live results can be published.
- `LLM_MODE=test` is for cheaper models. Those results can never be published.
- A hackathon that started in test mode stays in test mode. Make a new one for the live test.

These lines have no effect until step 2.1 is done.

## 4. Order of the first test

1. One small project of your own, with a budget of 1 dollar. Look at every reason and quote.
2. Three to five small projects, then a review, a report and publishing.
3. Calibration with at least 10 past projects. Decide about real use only after looking at its result, also if a target is missed.

## 5. Models and costs

Read from the public OpenRouter list on 28 December 2026. Prices change, so check again on the day.

| | Judge A: gpt-oss-120b | Judge B: qwen3-235b |
|---|---|---|
| Price for 1 million tokens in / out | $0.09 / $0.36 | $0.14 / $0.80 |
| Prices of the single providers | $0.03 to $0.35 / $0.15 to $0.95 | $0.07 to $0.14 / $0.44 to $0.83 |
| Longest input | 131,072 | 262,144 |
| Fixed answer format, fixed seed | Yes, with most providers | Yes |

The app already asks only for providers that support the fixed answer format and do not collect data.

The most it can cost with these prices, for projects of the largest size (100,000 tokens in, 8,000 out):

| | One round | If all need round 2 |
|---|---|---|
| 1 project | $0.03 | $0.06 |
| 5 projects | $0.16 | $0.32 |
| Calibration, 10 projects 3 times | $0.97 | $1.94 |
| 200 projects | $6.46 | $12.91 |

Repeated requests after an error cost extra.
