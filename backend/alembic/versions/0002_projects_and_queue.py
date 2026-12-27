"""projects and queue"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('queue_state',
    sa.Column('id', sa.SmallInteger(), nullable=False),
    sa.Column('paused', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('paused_by', sa.Uuid(), nullable=True),
    sa.Column('paused_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('worker_seen_at', sa.DateTime(timezone=True), nullable=True),
    sa.CheckConstraint('id = 1', name='ck_queue_state_one_row'),
    sa.ForeignKeyConstraint(['paused_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('plagiarism_checks',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('hackathon_id', sa.Uuid(), nullable=False),
    sa.Column('finished_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('threshold', sa.SmallInteger(), nullable=False),
    sa.Column('projects', sa.Integer(), nullable=False),
    sa.Column('pairs', sa.Integer(), nullable=False),
    sa.Column('new_matches', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['hackathon_id'], ['hackathons.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_plagiarism_checks_hackathon_id'), 'plagiarism_checks', ['hackathon_id'], unique=False)
    op.create_table('rubrics',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('hackathon_id', sa.Uuid(), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('created_by', sa.Uuid(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('used_at', sa.DateTime(timezone=True), nullable=True),
    sa.CheckConstraint("status IN ('DRAFT','ACTIVE','ARCHIVED')", name='ck_rubrics_status'),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['hackathon_id'], ['hackathons.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('hackathon_id', 'version', name='uq_rubrics_version')
    )
    op.create_index('uq_rubrics_one_active', 'rubrics', ['hackathon_id'], unique=True, postgresql_where=sa.text("status = 'ACTIVE'"))
    op.create_table('submissions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('hackathon_id', sa.Uuid(), nullable=False),
    sa.Column('team_name', sa.String(length=120), nullable=False),
    sa.Column('team_key', sa.String(length=360), nullable=False),
    sa.Column('version', sa.Integer(), nullable=False),
    sa.Column('is_kept', sa.Boolean(), nullable=True),
    sa.Column('status', sa.String(length=24), nullable=False),
    sa.Column('flags', postgresql.ARRAY(sa.String(length=32)), server_default=sa.text("'{}'"), nullable=False),
    sa.Column('problem', sa.Text(), nullable=True),
    sa.Column('file_name', sa.String(length=255), nullable=False),
    sa.Column('size_bytes', sa.BigInteger(), nullable=False),
    sa.Column('zip_sha256', sa.String(length=64), nullable=False),
    sa.Column('stored_name', sa.String(length=64), nullable=False),
    sa.Column('is_late', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('checked_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('uploaded_by', sa.Uuid(), nullable=False),
    sa.Column('uploaded_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("status IN ('UPLOADED','PACKED','ON_HOLD','DISQUALIFIED','QUEUED','EVALUATING','VERIFYING','AUTO_FINALISED','NEEDS_REVIEW','MANUALLY_FINALISED','PUBLISHED')", name='ck_submissions_status'),
    sa.ForeignKeyConstraint(['hackathon_id'], ['hackathons.id'], ),
    sa.ForeignKeyConstraint(['uploaded_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('hackathon_id', 'team_key', 'version', name='uq_submissions_version'),
    sa.UniqueConstraint('stored_name')
    )
    op.create_index('ix_submissions_status', 'submissions', ['hackathon_id', 'status'], unique=False)
    op.create_index('uq_submissions_one_kept', 'submissions', ['hackathon_id', 'team_key'], unique=True, postgresql_where=sa.text('is_kept'))
    op.create_table('jobs',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('hackathon_id', sa.Uuid(), nullable=False),
    sa.Column('submission_id', sa.Uuid(), nullable=True),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('state', sa.String(length=16), nullable=False),
    sa.Column('attempts', sa.SmallInteger(), server_default=sa.text('0'), nullable=False),
    sa.Column('error', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('run_after', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
    sa.CheckConstraint("kind IN ('STARTER','PACK','CHECK')", name='ck_jobs_kind'),
    sa.CheckConstraint("state IN ('QUEUED','RUNNING','DONE','FAILED')", name='ck_jobs_state'),
    sa.ForeignKeyConstraint(['hackathon_id'], ['hackathons.id'], ),
    sa.ForeignKeyConstraint(['submission_id'], ['submissions.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_jobs_hackathon', 'jobs', ['hackathon_id', 'id'], unique=False)
    op.create_index('ix_jobs_next', 'jobs', ['run_after', 'id'], unique=False, postgresql_where=sa.text("state = 'QUEUED'"))
    op.create_index(op.f('ix_jobs_submission_id'), 'jobs', ['submission_id'], unique=False)
    op.create_index('uq_jobs_one_check_waiting', 'jobs', ['hackathon_id'], unique=True, postgresql_where=sa.text("kind = 'CHECK' AND state = 'QUEUED'"))
    op.create_table('packed_files',
    sa.Column('submission_id', sa.Uuid(), nullable=False),
    sa.Column('text', sa.Text(), nullable=False),
    sa.Column('text_sha256', sa.String(length=64), nullable=False),
    sa.Column('content_sha256', sa.String(length=64), nullable=False),
    sa.Column('tokens_a', sa.Integer(), nullable=False),
    sa.Column('tokens_b', sa.Integer(), nullable=False),
    sa.Column('details', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('fingerprints', postgresql.ARRAY(sa.BigInteger()), nullable=False),
    sa.Column('sources', sa.LargeBinary(), nullable=False),
    sa.Column('packed_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['submission_id'], ['submissions.id'], ),
    sa.PrimaryKeyConstraint('submission_id')
    )
    op.create_table('plagiarism_decisions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('submission_id', sa.Uuid(), nullable=False),
    sa.Column('decision', sa.String(length=16), nullable=False),
    sa.Column('reason', sa.Text(), nullable=False),
    sa.Column('match_ids', postgresql.ARRAY(sa.Uuid()), nullable=False),
    sa.Column('decided_by', sa.Uuid(), nullable=False),
    sa.Column('decided_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("decision IN ('CLEAR','DISQUALIFY')", name='ck_plagiarism_decisions_decision'),
    sa.CheckConstraint('char_length(reason) >= 30', name='ck_plagiarism_decisions_reason'),
    sa.ForeignKeyConstraint(['decided_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['submission_id'], ['submissions.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_plagiarism_decisions_submission_id'), 'plagiarism_decisions', ['submission_id'], unique=False)
    op.create_table('plagiarism_matches',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('hackathon_id', sa.Uuid(), nullable=False),
    sa.Column('check_id', sa.Uuid(), nullable=False),
    sa.Column('submission_a', sa.Uuid(), nullable=False),
    sa.Column('submission_b', sa.Uuid(), nullable=False),
    sa.Column('reason', sa.String(length=16), nullable=False),
    sa.Column('similarity', sa.Numeric(precision=4, scale=1), nullable=False),
    sa.Column('regions', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("reason IN ('DUPLICATE','PLAGIARISM')", name='ck_plagiarism_matches_reason'),
    sa.CheckConstraint('submission_a < submission_b', name='ck_plagiarism_matches_order'),
    sa.ForeignKeyConstraint(['check_id'], ['plagiarism_checks.id'], ),
    sa.ForeignKeyConstraint(['hackathon_id'], ['hackathons.id'], ),
    sa.ForeignKeyConstraint(['submission_a'], ['submissions.id'], ),
    sa.ForeignKeyConstraint(['submission_b'], ['submissions.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('submission_a', 'submission_b', name='uq_plagiarism_matches_pair')
    )
    op.create_index(op.f('ix_plagiarism_matches_hackathon_id'), 'plagiarism_matches', ['hackathon_id'], unique=False)
    op.create_index(op.f('ix_plagiarism_matches_submission_b'), 'plagiarism_matches', ['submission_b'], unique=False)
    op.create_table('rubric_criteria',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('rubric_id', sa.Uuid(), nullable=False),
    sa.Column('position', sa.SmallInteger(), nullable=False),
    sa.Column('name', sa.String(length=120), nullable=False),
    sa.Column('description', sa.Text(), nullable=False),
    sa.Column('max_marks', sa.Numeric(precision=5, scale=1), nullable=False),
    sa.Column('low', sa.Text(), nullable=False),
    sa.Column('medium', sa.Text(), nullable=False),
    sa.Column('high', sa.Text(), nullable=False),
    sa.CheckConstraint('max_marks > 0 AND max_marks <= 100', name='ck_rubric_criteria_marks'),
    sa.ForeignKeyConstraint(['rubric_id'], ['rubrics.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_rubric_criteria_rubric', 'rubric_criteria', ['rubric_id', 'position'], unique=False)
    op.create_table('job_events',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('job_id', sa.BigInteger(), nullable=False),
    sa.Column('event', sa.String(length=16), nullable=False),
    sa.Column('at', sa.DateTime(timezone=True), server_default=sa.text('clock_timestamp()'), nullable=False),
    sa.Column('detail', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['job_id'], ['jobs.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_job_events_job_id'), 'job_events', ['job_id'], unique=False)
    op.add_column('hackathons', sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('hackathons', sa.Column('similarity_threshold', sa.SmallInteger(), server_default=sa.text('50'), nullable=False))
    op.add_column('hackathons', sa.Column('starter_file_name', sa.String(length=255), nullable=True))
    op.add_column('hackathons', sa.Column('starter_stored_name', sa.String(length=64), nullable=True))
    op.add_column('hackathons', sa.Column('starter_fingerprints', postgresql.ARRAY(sa.BigInteger()), nullable=True))

    op.create_check_constraint('ck_hackathons_threshold', 'hackathons', 'similarity_threshold BETWEEN 10 AND 100')
    op.execute("INSERT INTO queue_state (id) VALUES (1)")

    # Minimum rights for the app's database user. Decisions, matches and checks are never changed.
    op.execute("GRANT SELECT, INSERT, UPDATE ON submissions, jobs TO calibo_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON rubrics, rubric_criteria TO calibo_app")
    op.execute(
        "GRANT SELECT, INSERT ON packed_files, job_events, plagiarism_checks, plagiarism_matches,"
        " plagiarism_decisions TO calibo_app"
    )
    op.execute("GRANT SELECT, UPDATE ON queue_state TO calibo_app")


def downgrade() -> None:
    op.drop_constraint('ck_hackathons_threshold', 'hackathons')
    op.drop_column('hackathons', 'starter_fingerprints')
    op.drop_column('hackathons', 'starter_stored_name')
    op.drop_column('hackathons', 'starter_file_name')
    op.drop_column('hackathons', 'similarity_threshold')
    op.drop_column('hackathons', 'closed_at')
    op.drop_index(op.f('ix_job_events_job_id'), table_name='job_events')
    op.drop_table('job_events')
    op.drop_index('ix_rubric_criteria_rubric', table_name='rubric_criteria')
    op.drop_table('rubric_criteria')
    op.drop_index(op.f('ix_plagiarism_matches_submission_b'), table_name='plagiarism_matches')
    op.drop_index(op.f('ix_plagiarism_matches_hackathon_id'), table_name='plagiarism_matches')
    op.drop_table('plagiarism_matches')
    op.drop_index(op.f('ix_plagiarism_decisions_submission_id'), table_name='plagiarism_decisions')
    op.drop_table('plagiarism_decisions')
    op.drop_table('packed_files')
    op.drop_index('uq_jobs_one_check_waiting', table_name='jobs', postgresql_where=sa.text("kind = 'CHECK' AND state = 'QUEUED'"))
    op.drop_index(op.f('ix_jobs_submission_id'), table_name='jobs')
    op.drop_index('ix_jobs_next', table_name='jobs', postgresql_where=sa.text("state = 'QUEUED'"))
    op.drop_index('ix_jobs_hackathon', table_name='jobs')
    op.drop_table('jobs')
    op.drop_index('uq_submissions_one_kept', table_name='submissions', postgresql_where=sa.text('is_kept'))
    op.drop_index('ix_submissions_status', table_name='submissions')
    op.drop_table('submissions')
    op.drop_index('uq_rubrics_one_active', table_name='rubrics', postgresql_where=sa.text("status = 'ACTIVE'"))
    op.drop_table('rubrics')
    op.drop_index(op.f('ix_plagiarism_checks_hackathon_id'), table_name='plagiarism_checks')
    op.drop_table('plagiarism_checks')
    op.drop_table('queue_state')
