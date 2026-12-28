"""the code of the projects is deleted 90 days after publishing"""

import sqlalchemy as sa
from alembic import op

revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None

# The app may delete packed code now, but only when it is not needed for a result any more.
GUARD = """
CREATE FUNCTION packed_file_is_needed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.submissions s JOIN public.hackathons h ON h.id = s.hackathon_id
    WHERE s.id = OLD.submission_id AND h.status = 'PUBLISHED'
  ) THEN
    RAISE EXCEPTION 'code can only be deleted after publishing';
  END IF;
  RETURN OLD;
END $$
"""


def upgrade() -> None:
    op.add_column('hackathons', sa.Column('files_deleted_at', sa.DateTime(timezone=True), nullable=True))
    op.execute(GUARD)
    op.execute('CREATE TRIGGER packed_file_is_needed BEFORE DELETE ON packed_files FOR EACH ROW EXECUTE FUNCTION packed_file_is_needed()')
    op.execute('GRANT DELETE ON packed_files TO calibo_app')


def downgrade() -> None:
    op.execute('REVOKE DELETE ON packed_files FROM calibo_app')
    op.execute('DROP TRIGGER packed_file_is_needed ON packed_files')
    op.execute('DROP FUNCTION packed_file_is_needed()')
    op.drop_column('hackathons', 'files_deleted_at')
