import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { NotEqualTo } from './not-equal-to.js';
import { trimString } from './trim.js';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ListSlotDto {
  @Matches(TIME)
  start!: string;

  /** Before the start means past midnight. */
  @Matches(TIME)
  @NotEqualTo('start')
  end!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  courts!: number;
}

/** The whole set of `/list` defaults: every field is sent on each save. */
export class SetListSettingsDto {
  @Transform(trimString)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  defaultVenue!: string | null;

  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  playDays!: number[];

  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => ListSlotDto)
  slots!: ListSlotDto[];

  @IsInt()
  @Min(4)
  @Max(60)
  size!: number;
}
