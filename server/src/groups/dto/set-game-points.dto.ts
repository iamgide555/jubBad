import { IsIn } from 'class-validator';

/** Points that win one game. Strict: "21" or 20 is a 400. */
export class SetGamePointsDto {
  @IsIn([11, 15, 21])
  gamePoints!: number;
}
