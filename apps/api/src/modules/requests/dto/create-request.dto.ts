import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * Номер, которого в РФ не бывает: код не на 3, 4, 8, 9 или одна и та же цифра 9 раз из 10
 * («+7 999 999-99-99»). Красивые номера вроде 918 111-11-11 проходят.
 */
export function isImpossibleRuPhone(phone: string): boolean {
  const national = phone.replace(/\D/g, '').slice(1);
  if (national.length !== 10) return false; // длину проверяет Matches
  if (!/^[3489]/.test(national)) return true;
  return [...new Set(national)].some((d) => national.split(d).length - 1 >= 9);
}

@ValidatorConstraint({ name: 'ruPhoneExists' })
class RuPhoneExists implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value !== 'string' || !isImpossibleRuPhone(value);
  }
  defaultMessage() {
    return 'Проверьте номер телефона — такого номера не существует';
  }
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateRequestDto {
  @ApiProperty() @Transform(trim) @IsString() @MinLength(2, { message: 'Укажите имя' }) @MaxLength(100)
  name!: string;

  /** Российский номер: +7XXXXXXXXXX или 8XXXXXXXXXX, допускаются пробелы, скобки и дефисы */
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(32)
  @Matches(/^(\+7|7|8)[\s\-()]*(\d[\s\-()]*){10}$/, { message: 'Укажите российский номер телефона' })
  @Validate(RuPhoneExists)
  phone!: string;

  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsEmail() @MaxLength(200) email?: string;

  @ApiPropertyOptional({ enum: ['CONSULTATION', 'MORTGAGE', 'CALLBACK', 'SELECTION', 'CONTACT'] })
  @IsOptional() @IsString() @MaxLength(32) type?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() blockId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() listingId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) sourceUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) comment?: string;

  /** Галочка согласия на обработку ПД (не может быть отмечена заранее — проверяется на клиенте) */
  @ApiProperty() @IsBoolean() @Equals(true, { message: 'Нужно согласие на обработку персональных данных' })
  consent!: boolean;

  /** Дата редакции документа «Согласие на обработку ПД», например 2026-11-11 */
  @ApiProperty() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) consentVersion!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmSource?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmMedium?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmCampaign?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmContent?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) utmTerm?: string;

  /** Ловушка для ботов: поле скрыто от людей, заполненное — заявка не сохраняется */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) website?: string;
}
