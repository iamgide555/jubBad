import { SlipImagesModule } from '../sessions/slips/slip-images.module.js';
import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { GuestMenuService } from './guest-menu.service.js';
import { LineAccountsController } from './line-accounts.controller.js';
import { LineAccountsService } from './line-accounts.service.js';
import { LineClient } from './line-client.js';
import { LineGroupCommands } from './line-group-commands.js';
import { LineController } from './line.controller.js';
import { LineHostController } from './line-host.controller.js';
import { LineHostRosterService } from './line-host-roster.service.js';
import { LineHostService } from './line-host.service.js';
import { LineLinkService } from './line-link.service.js';
import { LineListService } from './line-list.service.js';
import { LineRosterService } from './line-roster.service.js';
import { LineShareController } from './line-share.controller.js';
import { LineSummaryController } from './line-summary.controller.js';
import { LineSummaryService } from './line-summary.service.js';
import { LineWebhookController } from './line-webhook.controller.js';
import { LineWebhookService } from './line-webhook.service.js';

// Must not import GroupsModule: GroupsModule imports this one (a deleted group
// asks the bot to leave), so the dependency runs one way.
@Module({
  imports: [PlansModule, SlipImagesModule],
  controllers: [LineAccountsController, LineController, LineHostController, LineShareController, LineSummaryController, LineWebhookController],
  providers: [
    GuestMenuService,
    // Stateless (only the database), so a second instance beside the auth module's is the same service.
    PasswordResetService,
    LineAccountsService,
    LineClient,
    LineGroupCommands,
    LineHostRosterService,
    LineHostService,
    LineLinkService,
    LineListService,
    LineRosterService,
    LineSummaryService,
    LineWebhookService
  ],
  exports: [GuestMenuService, LineAccountsService, LineClient, LineGroupCommands, LineHostService, LineLinkService, LineRosterService, LineSummaryService],
})
export class LineModule {}
