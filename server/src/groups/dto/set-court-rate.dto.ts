import { IsInt, Max, Min, ValidateIf } from 'class-validator';

/** Court price per court per hour in satang, or null to turn it off. A missing field is a 400. */
export class SetCourtRateDto {
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  courtRateSatang!: number | null;
}
