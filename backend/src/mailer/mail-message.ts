export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailContent {
  html: string;
  text: string;
}
