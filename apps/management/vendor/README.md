# Vendored packages

`asafarim-app-auth-1.0.0.tgz` is `pnpm pack` of `packages/app-auth` in
[asafarim-packages](https://github.com/AliSafari-IT/asafarim-packages) at commit
`0176b3ea8dc027d0801a4d5b445ecb1e9ad5397d`. The package is not on npm yet, so the app installs this file.

sha256 `88e4ec826cb9ac052b05134723fff853d010feaa232c91d0dbdba94b30dfa350`

To update: pack the new version there, replace the file, change the `file:` version in `package.json`, run
`npm install --package-lock-only` here and `pnpm install` at the root, then `pnpm --filter @breinhap/management build:account`.
