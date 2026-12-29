# Form Relay

**Developer tool** · Source under review

Collect structured responses through forms in compatible MCP clients.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Try a small example

Start with [`examples/project-intake.json`](examples/project-intake.json).

Review the field definitions. Use a fictional response and a short expiry, then confirm the record is removed. Full plugin validation expects separately packaged registration materials.

## Scope and data

This source tree includes the form server and client code. Full plugin validation requires additional files. Configure allowed hosts, origins and response retention before testing.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and npm. See [package scripts](package.json) for the full command list. Start in a clean checkout at the repository root.

```sh
npm ci --ignore-scripts
npm run check:public
```

Validates the supplied forms, runs type checks and source tests, and builds the widget and server. This check does not certify compatibility with an external form producer. This command uses the checked-out source and its declared dependencies. It needs no additional repository access.

The Compose example publishes port 7180 on loopback. Configure the permitted origins and hosts explicitly before starting the service.

The `conformance:form-contracts` command requires a separate runner absent from this checkout. Compare the fields in the [sample form](examples/project-intake.json) with the submitted record and check expiry using fictional data. Keep external contract conformance marked unverified.

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[MIT](LICENSE) applies to the original project material. Third-party components retain their own terms.
