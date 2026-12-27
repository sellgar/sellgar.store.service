import { Controller } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { plainToInstance, Type } from 'class-transformer';
import {
  Equals,
  IsDefined,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
  validateOrReject,
} from 'class-validator';
import { DataSource } from 'typeorm';

class FileSnapshot {
  @IsUUID() uuid: string;
  @IsString() @IsNotEmpty() @MaxLength(256) name: string;
  @IsInt() @Min(1) version: number;
  @IsString() status: string;
}
class FileChangedEvent {
  @IsUUID() eventUuid: string;
  @Equals('file.updated.v1') eventType: string;
  @Equals('file_srv') producer: string;
  @Equals(1) schemaVersion: number;
  @IsDefined() @ValidateNested() @Type(() => FileSnapshot) payload: FileSnapshot;
}

@Controller()
export class CategoryImageEventController {
  constructor(private readonly source: DataSource) {}
  @EventPattern<string>('file.updated.v1')
  async changed(@Payload() payload: unknown, @Ctx() context: RmqContext): Promise<void> {
    const channel = context.getChannelRef(),
      message = context.getMessage();
    const event = plainToInstance(FileChangedEvent, payload);
    try {
      await validateOrReject(event);
    } catch {
      channel.nack(message, false, false);
      return;
    }
    try {
      if (event.payload.status === 'ready')
        await this.source.query(
          'UPDATE category_image SET file_name=$2, source_version=$3 WHERE image_uuid=$1 AND source_version<$3',
          [event.payload.uuid, event.payload.name, event.payload.version],
        );
      channel.ack(message);
    } catch (error) {
      channel.nack(message, false, true);
      throw error;
    }
  }
}
