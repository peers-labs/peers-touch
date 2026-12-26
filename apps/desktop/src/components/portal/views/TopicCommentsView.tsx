import { useEffect, useState } from 'react';
import { IconButton, Text, TextField, Flex} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { MessageCircle, Trash2 } from 'lucide-react';

import { useTopicCommentStore, type TopicComment } from '../../../store/topicComments';

interface TopicCommentsViewProps {
  topicKey: string;
}

export function TopicCommentsView({ topicKey }: TopicCommentsViewProps) {
  const { t } = useTranslation('chat');
  const comments = useTopicCommentStore((s) => s.commentsByTopic[topicKey] || []);
  const addComment = useTopicCommentStore((s) => s.addComment);
  const deleteComment = useTopicCommentStore((s) => s.deleteComment);
  const loadComments = useTopicCommentStore((s) => s.loadComments);
  const [input, setInput] = useState('');

  // Load durable comments for this topic from Station on mount / topic change.
  useEffect(() => {
    void loadComments(topicKey);
  }, [topicKey, loadComments]);

  const handleSubmit = () => {
    if (!input.trim()) return;
    addComment(topicKey, input);
    setInput('');
  };

  return (
    <Flex style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Flex
        direction="row"
        align="center"
        gap={8}
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--pt-border)',
          flexShrink: 0,
        }}
      >
        <MessageCircle size={16} color="var(--pt-primary)" />
        <Text strong style={{ fontSize: 13 }}>
          {t('chat.topicComments.title')}
        </Text>
        <Text tone="secondary" style={{ fontSize: 11 }}>
          ({comments.length})
        </Text>
      </Flex>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          padding: '12px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {comments.length === 0 ? (
          <Text tone="secondary" style={{ fontSize: 12, textAlign: 'center', marginTop: 24 }}>
            {t('chat.topicComments.empty')}
          </Text>
        ) : (
          comments.map((comment: TopicComment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              onDelete={() => deleteComment(topicKey, comment.id)}
            />
          ))
        )}
      </div>

      <Flex
        direction="row"
        gap={8}
        style={{
          padding: '8px 16px',
          borderTop: '1px solid var(--pt-border)',
          flexShrink: 0,
        }}
      >
        <TextField
          value={input}
          onValueChange={setInput}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={t('chat.topicComments.placeholder')}
          density="compact"
          style={{ flex: 1 }}
        />
        <IconButton
          actionId="topic-comment.send"
          iconId="send"
          iconSize={14}
          label={t('common.action.send', { ns: 'common' })}
          emphasis="primary"
          availability={!input.trim()
            ? { kind: 'disabled', reason: t('chat.topicComments.placeholder') }
            : undefined}
          onActivate={handleSubmit}
        />
      </Flex>
    </Flex>
  );
}

function CommentItem({ comment, onDelete }: { comment: TopicComment; onDelete: () => void }) {
  const { t } = useTranslation('chat');
  const timeStr = new Date(comment.createdAt).toLocaleString();
  return (
    <Flex
      style={{
        padding: '8px 10px',
        borderRadius: 6,
        background: 'var(--pt-subtle)',
        fontSize: 13,
      }}
    >
      <Flex direction="row" justify="space-between" align="center">
        <Text tone="secondary" style={{ fontSize: 10 }}>
          {timeStr}
        </Text>
        <button
          type="button"
          onClick={onDelete}
          aria-label={t('common.action.delete', { ns: 'common' })}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: 2,
            color: 'var(--pt-muted)',
            display: 'flex',
          }}
        >
          <Trash2 size={11} />
        </button>
      </Flex>
      <div style={{ marginTop: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {comment.content}
      </div>
    </Flex>
  );
}
