# Email template assets

verification-email.html supplies an inline-CSS button; verification-email.txt is its plain-text link alternative.
Both interpolate only {{verificationUrl}}. MailTemplateService loads these module-relative assets and uses
HelpersModule's TemplateRendererService for context-appropriate escaping. Nest copies the directory to dist/mailer/templates.

These original HTML/text assets remain dedicated under [CC0](LICENSE). They use no copied third-party code,
remote images or external fonts. Common layout patterns were researched in
[Waypoint's MIT-licensed templates](https://github.com/usewaypoint/responsive-transactional-email-templates).
No Waypoint code was incorporated. See the [CC0 deed](https://creativecommons.org/publicdomain/zero/1.0/).

Auth owns the configured frontend destination and token-bearing fragment. The button navigates; it never calls a state-changing GET.
The implemented frontend captures/scrubs fragment proof and confirms only after explicit user action.
Static rendering does not establish every email client's compatibility.
