# Documentation

Find the task you are doing. Every page here answers one question.

## Start here

| I want to… | Read |
| --- | --- |
| Run the project on my machine | [`../README.md`](../README.md) |
| Understand how accounts and sessions work | [`systems/user-service.md`](systems/user-service.md) |
| Understand the typing course rules | [`systems/learning-path.md`](systems/learning-path.md) |
| Understand the React app | [`systems/client-app.md`](systems/client-app.md) |
| Follow the scaling work from the first load test through pod failure | [Scaling Rugo](scaling-journey/README.md) |
| Watch metrics, logs, or traces | [`systems/observability.md`](systems/observability.md) |
| Check which AWS services we depend on | [`systems/aws-services.md`](systems/aws-services.md) |
| Write or run tests | [`tests-docs/README.md`](tests-docs/README.md) |
| Get my change merged | [`contributor-guides/README.md`](contributor-guides/README.md) |
| Cut a release or deploy | [`contributor-guides/ci-cd.md`](contributor-guides/ci-cd.md) |
| Plan an Oracle deployment | [OKE topology and rollback](systems/oci-deployment.md) |
| Work on the Go service day to day | [`contributor-guides/go-services.md`](contributor-guides/go-services.md) |
| Report a security problem | [`../SECURITY.md`](../SECURITY.md) |

## Other folders

| Folder | Use it for |
| --- | --- |
| [`issues/`](issues/) | Reproducible bugs and unplanned follow-up work |
| [`plans/`](plans/) | Design and implementation plans before significant work |
| [`post-mortems/`](post-mortems/) | Blameless reviews after an incident |

## Rules that keep this readable

- One page per question. If a page grows two subjects, split it.
- Lead with what a reader does, then explain why it works that way.
- Prefer a short table or a numbered list over a paragraph.
- Every command must be copy-pasteable and current.

Test suites live outside this folder, in [`/tests`](../tests/).
