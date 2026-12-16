import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, Logger } from '@vendure/core';

import { ServiceSessionAttendedEvent } from '../../../../contracts';
import { loggerCtx } from '../constants';
import { ReviewAttendanceService } from '../services/review-attendance.service';

/**
 * Records `ServiceSessionAttendedEvent` as review evidence. A failure is logged and never blocks the
 * publisher: the worst case is a buyer who cannot review yet, and the publisher can send the event again.
 */
@Injectable()
export class ServiceSessionAttendanceSubscriber implements OnModuleInit {
    constructor(
        private readonly eventBus: EventBus,
        private readonly attendance: ReviewAttendanceService,
    ) {}

    onModuleInit(): void {
        this.eventBus.ofType(ServiceSessionAttendedEvent).subscribe(event => {
            void this.handle(event);
        });
    }

    async handle(event: ServiceSessionAttendedEvent): Promise<void> {
        try {
            await this.attendance.record(event.payload);
        } catch (err) {
            Logger.error(
                `Could not record attendance ${String(event.payload?.attendanceId)}: ${
                    err instanceof Error ? err.message : String(err)
                }`,
                loggerCtx,
            );
        }
    }
}
