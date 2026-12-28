# Form Relay · Current scope

Collect structured responses through forms in compatible MCP clients.

This source tree includes the form server and client code. Full plugin validation requires additional files. Configure allowed hosts, origins and response retention before testing.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../examples/project-intake.json). Compare the observed result with the expected behavior before relying on it.

The Compose example publishes port 7180 on loopback. Configure the permitted origins and hosts explicitly before starting the service.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Test references

- [`tests/core.test.ts`](../tests/core.test.ts)
- [`tests/file-store.test.ts`](../tests/file-store.test.ts)
- [`tests/logger.test.ts`](../tests/logger.test.ts)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.

## Server and plugin boundaries

Run `npm run validate:examples` after installing the dependencies. Submit a fictional project intake to an isolated instance. Check that only the intended client receives it, then verify the response becomes unavailable after the configured retention interval. Clear the test store before reuse.

The [plugin verifier](../scripts/validate-package.mjs) separately requires the plugin manifest, MCP configuration and structured-input skill. Keep client credentials out of the example. A server build alone cannot establish plugin registration.
