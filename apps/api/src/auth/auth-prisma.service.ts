import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "@omnicommerce/database";

@Injectable()
export class AuthPrismaService
  extends PrismaClient
  implements OnModuleDestroy
{
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
