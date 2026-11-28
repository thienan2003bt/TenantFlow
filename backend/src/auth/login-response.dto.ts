import { ApiProperty } from "@nestjs/swagger";

export class LoginAcceptedResponse {
  @ApiProperty({ example: "Login request accepted." })
  message!: string;

  @ApiProperty({
    example: { id: "user-id", email: "user@example.com", status: "active", emailVerified: true },
  })
  user: {
    id: string;
    email: string;
    status: string;
    emailVerified: boolean;
  };
}

export class LoginErrorResponse {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}
