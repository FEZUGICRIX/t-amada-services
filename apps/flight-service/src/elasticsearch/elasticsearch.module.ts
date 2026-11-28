import { Module } from '@nestjs/common';
import { CitiesSearchService } from './cities-search.service';

@Module({
  providers: [CitiesSearchService],
  exports: [CitiesSearchService],
})
export class ElasticsearchModule {}
