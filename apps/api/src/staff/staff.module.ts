import { Global, Module, forwardRef } from '@nestjs/common';
import { VerificationModule } from '../verification/verification.module';
import { EmailService } from './email.service';
import { StaffAlertsService } from './staff-alerts.service';
import { StaffController } from './staff.controller';
import { StaffNotificationService } from './staff-notification.service';

@Global()
@Module({
  imports: [forwardRef(() => VerificationModule)],
  controllers: [StaffController],
  providers: [EmailService, StaffAlertsService, StaffNotificationService],
  exports: [StaffAlertsService, StaffNotificationService, EmailService],
})
export class StaffModule {}
