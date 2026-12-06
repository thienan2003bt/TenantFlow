# Verification email assets

verification-email.html is the primary message, with inline CSS, a single-column table layout and system fonts.
verification-email.txt is its plain-text alternative. Both use only {{token}} and {{expiresAt}} placeholders.
The renderer accepts a canonical token and finite expiry, so no user-supplied HTML is interpolated.
Nest copies this directory into dist/auth/templates; the compiled smoke check verifies the assets from another directory.

These are original TenantFlow assets dedicated under [CC0](LICENSE); they contain no copied third-party template code,
remote images or external fonts. This dedication applies only to the two template assets.
Common transactional layout patterns were researched in
[Waypoint's free templates](https://github.com/usewaypoint/responsive-transactional-email-templates),
whose [MIT license](https://github.com/usewaypoint/responsive-transactional-email-templates/blob/main/LICENSE)
requires a notice when its code is reused. No Waypoint code was incorporated.
See the [CC0 deed](https://creativecommons.org/publicdomain/zero/1.0/) and linked legal code for the dedication.

The token block remains selectable and wraps on narrow screens. There is no activation GET link or frontend URL.
Browser previews verify the local layout; they do not establish compatibility with every email client.
