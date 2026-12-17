
package net.noahf.firegen.api.style;

import lombok.AllArgsConstructor;
import lombok.Getter;

@Getter
@AllArgsConstructor
public enum StatusBackground {
    DEFAULT("\u001B[49m", "\u001B[0m"),

    BLACK("\u001B[40m", "\u001B[40m"),
    RED("\u001B[41m", "\u001B[41m"),
    GREEN("\u001B[42m", "\u001B[42m"),
    YELLOW("\u001B[43m", "\u001B[43m"),
    BLUE("\u001B[44m", "\u001B[44m"),
    PURPLE("\u001B[45m", "\u001B[45m"),
    CYAN("\u001B[46m", "\u001B[46m"),
    WHITE("\u001B[47m", "\u001B[47m"),

    BRIGHT_BLACK("\u001B[100m", "\u001B[100m"),
    BRIGHT_RED("\u001B[101m", "\u001B[101m"),
    BRIGHT_GREEN("\u001B[102m", "\u001B[102m"),
    BRIGHT_YELLOW("\u001B[103m", "\u001B[103m"),
    BRIGHT_BLUE("\u001B[104m", "\u001B[104m"),
    BRIGHT_PURPLE("\u001B[105m", "\u001B[105m"),
    BRIGHT_CYAN("\u001B[106m", "\u001B[106m"),
    BRIGHT_WHITE("\u001B[107m", "\u001B[107m"),

    GRAY("\u001B[48;5;245m", "\u001B[100m"),
    DARK_GRAY("\u001B[48;5;240m", "\u001B[100m"),

    ORANGE("\u001B[48;5;208m", "\u001B[43m"),
    DARK_ORANGE("\u001B[48;5;166m", "\u001B[43m"),
    LIGHT_ORANGE("\u001B[48;5;214m", "\u001B[103m"),

    PINK("\u001B[48;5;213m", "\u001B[45m"),
    LIGHT_PINK("\u001B[48;5;218m", "\u001B[105m"),
    HOT_PINK("\u001B[48;5;198m", "\u001B[105m"),

    DARK_PURPLE("\u001B[48;5;54m", "\u001B[45m"),
    LIGHT_PURPLE("\u001B[48;5;183m", "\u001B[105m"),

    LIME("\u001B[48;5;118m", "\u001B[102m"),
    DARK_GREEN("\u001B[48;5;22m", "\u001B[42m"),
    LIGHT_GREEN("\u001B[48;5;120m", "\u001B[102m"),

    TEAL("\u001B[48;5;37m", "\u001B[46m"),
    DARK_CYAN("\u001B[48;5;30m", "\u001B[46m"),
    LIGHT_CYAN("\u001B[48;5;159m", "\u001B[106m"),

    NAVY("\u001B[48;5;17m", "\u001B[44m"),
    DARK_BLUE("\u001B[48;5;18m", "\u001B[44m"),
    LIGHT_BLUE("\u001B[48;5;117m", "\u001B[104m"),
    SKY_BLUE("\u001B[48;5;117m", "\u001B[104m"),

    GOLD("\u001B[48;5;220m", "\u001B[103m"),
    LIGHT_YELLOW("\u001B[48;5;229m", "\u001B[103m"),

    BROWN("\u001B[48;5;130m", "\u001B[43m"),
    DARK_BROWN("\u001B[48;5;94m", "\u001B[43m"),
    LIGHT_BROWN("\u001B[48;5;180m", "\u001B[103m");

    private final String code;
    private final String fallbackCode;

    public String wrap(String text) {
        return code + text + "\u001B[0m";
    }

    public String wrapFallback(String text) {
        return fallbackCode + text + "\u001B[0m";
    }
}
