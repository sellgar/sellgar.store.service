import { IsInt, IsISO8601, IsObject, IsString, IsUUID, Min, MinLength, MaxLength } from 'class-validator';

export class IntegrationEventDto {
  @IsUUID()
  eventUuid: string;

  @IsString()
  eventType: string;

  @IsInt()
  @Min(1)
  schemaVersion: number;

  @IsString()
  producer: string;

  @IsString()
  aggregateType: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  aggregateId: string;

  @IsInt()
  @Min(1)
  aggregateVersion: number;

  @IsISO8601()
  occurredAt: string;

  @IsObject()
  payload: Record<string, unknown>;
}
