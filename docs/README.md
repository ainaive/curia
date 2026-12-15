# Curia documentation

Developer documentation is in English. The user and admin manual is in Chinese, and Curia serves
it in the app.

| Document                                                         | Read it when you want to know                                               |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [architecture.md](architecture.md)                               | How the pieces fit: system context, code layers, request lifecycles         |
| [design/requirement-workflow.md](design/requirement-workflow.md) | The state machine, who may do what, priority, duplicates, notifications     |
| [design/data-model.md](design/data-model.md)                     | Every table, how they relate, and the schema conventions                    |
| [design/atomgit-sync.md](design/atomgit-sync.md)                 | How scheduled requirements become AtomGit issues and come back as delivered |
| [design/background-jobs.md](design/background-jobs.md)           | The job outbox, retries and the cron tick                                   |
| [design/auth-and-permissions.md](design/auth-and-permissions.md) | Sign-in, the org gate, roles and where permissions are checked              |
| [design/excel-import.md](design/excel-import.md)                 | The four-step import wizard                                                 |
| [atomgit-api-notes.md](atomgit-api-notes.md)                     | What the GitCode v5 API does, what Curia assumes, what the spike verified   |
| [operations.md](operations.md)                                   | Deploying, configuring, monitoring and troubleshooting production           |
| [development.md](development.md)                                 | Local setup, the test layers, conventions and recipes for common changes    |
| [adr/](adr/README.md)                                            | Why things are the way they are: one record per decision                    |

The UI design canvas (9 artboards, Chinese UI) is at
<https://claude.ai/artifact/DmVLZYRFeTFh57aZogXBX7>.

## What to update when

| You changed                                           | Update                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| How a subsystem behaves                               | Its note under `design/`                                            |
| The architecture, or a choice that is hard to reverse | Add an ADR under `adr/`; supersede an old one instead of editing it |
| An environment variable                               | `.env.example` and the table in `operations.md`                     |
