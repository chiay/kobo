import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PlaybookModel, PlaybookSchema } from './playbook.schema';
import { PlaybooksService } from './playbooks.service';
import { PlaybooksController } from './playbooks.controller';
import { ProjectsService } from '../projects/projects.service';
import { ProjectModel, ProjectSchema } from '../projects/project.schema';

/**
 * Playbooks feature module, imported by AppModule. The rest of the API
 * uses AppModule's flat provider list; ProjectsService is declared here
 * as well so this module is self-contained (its default-Project cache is
 * per-instance but resolution is DB-backed and idempotent).
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PlaybookModel.name, schema: PlaybookSchema },
      { name: ProjectModel.name, schema: ProjectSchema },
    ]),
  ],
  controllers: [PlaybooksController],
  providers: [PlaybooksService, ProjectsService],
  exports: [PlaybooksService],
})
export class PlaybooksModule {}
