package net.noahf.firegen.discord.utilities.errors;

import lombok.Getter;

@Getter
public class FireGenError extends RuntimeException {

    private final ErrorCode errorCode;
    private final String textOnlyMessage;

    public FireGenError(ErrorCode errorCode) {
        this(errorCode, errorCode.getBriefExplanation());
    }

    public FireGenError(ErrorCode errorCode, String message) {
        super(errorCode.name() + ": " + message + " (code " + errorCode.getCode() + ")");
        this.errorCode = errorCode;
        this.textOnlyMessage = message;
    }

    public FireGenError(ErrorCode errorCode, String message, Throwable cause) {
        super(errorCode.name() + ": " + message + " (code " + errorCode.getCode() + ")", cause);
        this.errorCode = errorCode;
        this.textOnlyMessage = message;
    }

}
