import { useTheme } from "../providers/theme";

type Props = {
  children: React.ReactNode;
};

export function ThemedRoot({ children }: Props) {
  const { colors } = useTheme();

  return (
    <box
      flexGrow={1}
      backgroundColor={colors.background}
      justifyContent="center"
      alignItems="center"
    >
      <box
        flexDirection="column"
        alignItems="center"
        gap={4}
        width="100%"
        maxWidth={84}
      >
        {children}
      </box>
    </box>
  );
}
