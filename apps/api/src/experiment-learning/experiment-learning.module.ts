import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { ExperimentLearningController } from "./experiment-learning.controller.js";
import { ExperimentLearningService } from "./experiment-learning.service.js";

@Module({ imports: [AuthModule], controllers: [ExperimentLearningController], providers: [ExperimentLearningService] })
export class ExperimentLearningModule {}
