import { useId, useRef, useState } from 'react';
import type {
  ComponentProps,
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import { Box, Text, Textarea } from '@mantine/core';

type TextareaProps = ComponentProps<typeof Textarea>;

interface Props extends Omit<TextareaProps, 'autosize' | 'maxRows' | 'minRows'> {
  minRows?: number;
  maxRows?: number;
  minHeight?: number;
  maxHeight?: number;
  inputStyles?: CSSProperties;
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  required?: boolean;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function ResizableTextarea({
  minRows = 2,
  maxRows,
  minHeight = 64,
  maxHeight,
  inputStyles,
  label,
  description,
  error,
  required,
  styles,
  ...props
}: Props) {
  const limit = maxHeight ?? (maxRows ? maxRows * 22 + 22 : 360);
  const initialHeight = clamp(minRows * 22 + 22, minHeight, limit);
  const [height, setHeight] = useState(initialHeight);
  const generatedId = useId();
  const inputId = props.id || generatedId;
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);

  const resizeTo = (value: number) => setHeight(clamp(value, minHeight, limit));

  const startDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startHeight: height };
  };

  const moveDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!drag.current) return;
    resizeTo(drag.current.startHeight + event.clientY - drag.current.startY);
  };

  const endDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    resizeTo(height + (event.key === 'ArrowDown' ? 16 : -16));
  };

  const styleObject = typeof styles === 'object' && styles ? styles : {};
  const inputStyle =
    typeof styleObject.input === 'object' && styleObject.input ? styleObject.input : {};

  return (
    <Box className="ring-resizable-field">
      {label ? (
        <Text component="label" htmlFor={inputId} className="ring-field-label">
          {label}
          {required ? <span className="ring-field-required"> *</span> : null}
        </Text>
      ) : null}

      <Box className="ring-resizable-textarea">
        <Textarea
          {...props}
          id={inputId}
          rows={undefined}
          styles={{
            ...styleObject,
            input: {
              ...inputStyle,
              ...inputStyles,
              height,
              minHeight: height,
              maxHeight: height,
              resize: 'none',
              paddingBottom: 18,
            },
          }}
        />
        <span
          className="ring-resize-grip"
          role="separator"
          aria-label="Изменить высоту поля"
          aria-orientation="horizontal"
          tabIndex={0}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleKeyDown}
        >
          <svg width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M11 4L4 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M11 7.5L7.5 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M11 11H11.01" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </span>
      </Box>

      {error ? (
        <Text className="ring-field-error">{error}</Text>
      ) : description ? (
        <Text className="ring-field-description">{description}</Text>
      ) : null}
    </Box>
  );
}
