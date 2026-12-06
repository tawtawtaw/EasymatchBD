import { IsIn } from 'class-validator';

export class SetIdentityDocumentKindDto {
  @IsIn(['nid', 'passport'])
  kind!: 'nid' | 'passport';
}
