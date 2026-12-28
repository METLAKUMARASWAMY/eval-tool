"""problem statements with versions and files, and a new check when the starter code changes"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None

# What the judges have already read stays as it was, whatever the app does.
LOCKED = """
CREATE FUNCTION problem_version_is_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.used_at IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.text <> OLD.text
      OR NEW.version <> OLD.version OR NEW.hackathon_id <> OLD.hackathon_id OR NEW.used_at IS NULL) THEN
    RAISE EXCEPTION 'this problem statement was used by the judges and cannot change';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$
"""
RESULTS = ('model_runs', 'verifications', 'manual_reviews')


def ref(name: str, target: str, nullable: bool = False, **options: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(target, **options), nullable=nullable)


def time(name: str, nullable: bool = False, default: str | None = None) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable, server_default=sa.text(default) if default else None)


def upgrade() -> None:
    op.create_table(
        'problem_versions',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('hackathon_id', 'hackathons.id'),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('text', sa.Text(), nullable=False),
        # Empty only for texts that are older than this table.
        sa.Column('tokens', sa.Integer(), nullable=True),
        sa.Column('is_current', sa.Boolean(), nullable=False),
        sa.Column('reason', sa.Text(), nullable=True),
        ref('saved_by', 'users.id'),
        time('saved_at', default='now()'),
        time('used_at', nullable=True),
        sa.CheckConstraint("btrim(text) <> ''", name='ck_problem_versions_text'),
        sa.UniqueConstraint('hackathon_id', 'version', name='uq_problem_versions_version'),
    )
    op.create_index('uq_problem_versions_current', 'problem_versions', ['hackathon_id'], unique=True, postgresql_where=sa.text('is_current'))
    op.execute("""
        INSERT INTO problem_versions (id, hackathon_id, version, text, is_current, saved_by, saved_at, used_at)
        SELECT gen_random_uuid(), h.id, 1, h.problem_statement, true, h.created_by, h.created_at,
          coalesce(h.evaluation_started_at, (SELECT min(r.started_at) FROM model_runs r
            JOIN submissions s ON s.id = r.submission_id WHERE s.hackathon_id = h.id))
        FROM hackathons h
    """)
    op.drop_column('hackathons', 'problem_statement')
    op.execute(LOCKED)
    op.execute('CREATE TRIGGER problem_version_locked BEFORE UPDATE OR DELETE ON problem_versions FOR EACH ROW EXECUTE FUNCTION problem_version_is_locked()')

    # Every result knows which problem statement it was made with.
    for table in RESULTS:
        op.add_column(table, sa.Column('problem_id', sa.Uuid(), nullable=True))
        op.execute(f"""
            UPDATE {table} t SET problem_id = p.id FROM submissions s
            JOIN problem_versions p ON p.hackathon_id = s.hackathon_id WHERE s.id = t.submission_id
        """)
        op.alter_column(table, 'problem_id', nullable=False)
        op.create_foreign_key(f'{table}_problem_id_fkey', table, 'problem_versions', ['problem_id'], ['id'])
        op.create_index(f'ix_{table}_problem_id', table, ['problem_id'])

    op.create_table(
        'problem_files',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('uploaded_by', 'users.id'),
        ref('parent_id', 'problem_files.id', nullable=True, ondelete='CASCADE'),
        sa.Column('name', sa.String(1000), nullable=False),
        sa.Column('kind', sa.String(8), nullable=False),
        sa.Column('size_bytes', sa.BigInteger(), nullable=False),
        sa.Column('sha256', sa.String(64), nullable=False),
        sa.Column('stored_name', sa.String(64), nullable=False),
        sa.Column('state', sa.String(8), nullable=False),
        sa.Column('attempts', sa.SmallInteger(), nullable=False, server_default=sa.text('0')),
        sa.Column('problem', sa.Text(), nullable=True),
        sa.Column('text', sa.Text(), nullable=True),
        sa.Column('notes', sa.ARRAY(sa.Text()), nullable=False, server_default=sa.text("'{}'")),
        sa.Column('listing', postgresql.JSONB(), nullable=True),
        time('created_at', default='now()'),
        sa.CheckConstraint("kind IN ('PDF','DOCX','TXT','MD','CSV','ZIP','STARTER')", name='ck_problem_files_kind'),
        sa.CheckConstraint("state IN ('WAITING','READING','READY','FAILED')", name='ck_problem_files_state'),
        sa.CheckConstraint("kind <> 'STARTER' OR parent_id IS NOT NULL", name='ck_problem_files_starter'),
        sa.UniqueConstraint('stored_name', name='uq_problem_files_stored_name'),
    )
    op.create_index('ix_problem_files_parent_id', 'problem_files', ['parent_id'])
    op.create_index('ix_problem_files_waiting', 'problem_files', ['created_at'], postgresql_where=sa.text("state = 'WAITING'"))
    op.create_table(
        'problem_version_files',
        ref('version_id', 'problem_versions.id'),
        ref('file_id', 'problem_files.id'),
        sa.Column('position', sa.SmallInteger(), nullable=False),
        sa.PrimaryKeyConstraint('version_id', 'file_id'),
    )
    op.create_index('ix_problem_version_files_file_id', 'problem_version_files', ['file_id'])

    # What Reviewers can look at.
    op.add_column('hackathons', sa.Column('starter_text', sa.Text(), nullable=True))
    # A match that disappears, because its code is starter code now, is kept but no longer counts.
    op.add_column('plagiarism_matches', time('superseded_at', nullable=True))
    op.drop_constraint('uq_plagiarism_matches_pair', 'plagiarism_matches')
    op.create_index('uq_plagiarism_matches_pair', 'plagiarism_matches', ['submission_a', 'submission_b'], unique=True, postgresql_where=sa.text('superseded_at IS NULL'))
    op.add_column('plagiarism_checks', sa.Column('starter_stored_name', sa.String(64), nullable=True))
    op.execute('UPDATE plagiarism_checks c SET starter_stored_name = h.starter_stored_name FROM hackathons h WHERE h.id = c.hackathon_id')

    op.execute('GRANT SELECT, INSERT, UPDATE ON problem_versions TO calibo_app')
    op.execute('GRANT SELECT, INSERT, UPDATE, DELETE ON problem_files TO calibo_app')
    op.execute('GRANT SELECT, INSERT, DELETE ON problem_version_files TO calibo_app')
    op.execute('GRANT UPDATE (superseded_at) ON plagiarism_matches TO calibo_app')


def downgrade() -> None:
    op.drop_column('plagiarism_checks', 'starter_stored_name')
    op.execute('DELETE FROM plagiarism_matches WHERE superseded_at IS NOT NULL')
    op.drop_index('uq_plagiarism_matches_pair', 'plagiarism_matches')
    op.create_unique_constraint('uq_plagiarism_matches_pair', 'plagiarism_matches', ['submission_a', 'submission_b'])
    op.drop_column('plagiarism_matches', 'superseded_at')
    op.execute('REVOKE UPDATE ON plagiarism_matches FROM calibo_app')
    op.drop_column('hackathons', 'starter_text')
    op.add_column('hackathons', sa.Column('problem_statement', sa.Text(), nullable=True))
    op.execute('UPDATE hackathons h SET problem_statement = p.text FROM problem_versions p WHERE p.hackathon_id = h.id AND p.is_current')
    op.alter_column('hackathons', 'problem_statement', nullable=False)
    op.drop_table('problem_version_files')
    op.drop_table('problem_files')
    for table in RESULTS:
        op.drop_column(table, 'problem_id')
    op.drop_table('problem_versions')
    op.execute('DROP FUNCTION problem_version_is_locked()')
