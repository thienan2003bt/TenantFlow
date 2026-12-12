# Email template assets

verification-email.html supplies an inline-CSS button; verification-email.txt is its plain-text link alternative.
They interpolate only {{verificationUrl}}.
password-reset-email.html/.txt provide reset navigation through {{resetUrl}} and thirty-minute expiry guidance.
password-changed-email.html/.txt contain a proof-free notice and no placeholders. MailTemplateService loads these module-relative assets and uses
HelpersModule's TemplateRendererService for context-appropriate escaping. Nest copies the directory to dist/mailer/templates.

These original HTML/text assets remain dedicated under [CC0](LICENSE). They use no copied third-party code,
remote images or external fonts. Common layout patterns were researched in
[Waypoint's MIT-licensed templates](https://github.com/usewaypoint/responsive-transactional-email-templates).
No Waypoint code was incorporated. See the [CC0 deed](https://creativecommons.org/publicdomain/zero/1.0/).

Auth owns the configured frontend destination and token-bearing fragment. The button navigates; it never calls a state-changing GET.
The implemented verification frontend captures/scrubs proof and confirms only after explicit user action.
The reset frontend captures/scrubs fragment proof and submits matching new passwords only after explicit user action.
Static rendering does not establish every email client's compatibility.
