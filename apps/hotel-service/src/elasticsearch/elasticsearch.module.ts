import { Module } from '@nestjs/common';
import { HotelsSearchService } from './hotels-search.service';

@Module({
  providers: [HotelsSearchService],
  exports: [HotelsSearchService],
})
export class ElasticsearchModule {}
