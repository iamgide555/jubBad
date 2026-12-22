import { IsBoolean } from 'class-validator';

export class SetPlayerRegularDto {
  @IsBoolean()
  regular!: boolean;
}
