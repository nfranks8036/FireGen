package net.noahf.firegen.discord.web.api;

import net.noahf.firegen.discord.services.ServiceResponse;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.time.LocalDateTime;

public record ApiResponse<T>(
        int status,
        boolean success,
        LocalDateTime timestamp,
        T response
) {

    public static ResponseEntity<ApiResponse<?>> ok(Object response) {
        return ResponseEntity.ok(
                new ApiResponse<>(HttpStatus.OK, true, response)
        );
    }

    public static ResponseEntity<ApiResponse<?>> fail(String message) {
        return ResponseEntity.badRequest().body(
                new ApiResponse<>(HttpStatus.BAD_REQUEST, false, message)
        );
    }

    public static ResponseEntity<ApiResponse<?>> fail(String message, Throwable throwable) {
        return ResponseEntity.badRequest().body(
                new ApiResponse<>(HttpStatus.BAD_REQUEST, false, new IncludeError(message, throwable.getClass().getCanonicalName(), throwable.getMessage()))
        );
    }

    public static ResponseEntity<ApiResponse<?>> fail(FireGenError error) {
        return ResponseEntity.badRequest().body(
                new ApiResponse<>(HttpStatus.BAD_REQUEST, false, new IncludeFireGenError(error.getErrorCode().name(), error.getErrorCode().getCode(), error.getTextOnlyMessage()))
        );
    }

    public static ResponseEntity<ApiResponse<?>> notFound(String message) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(
                new ApiResponse<>(HttpStatus.NOT_FOUND, false, message)
        );
    }

    public static ResponseEntity<ApiResponse<?>> status(HttpStatus status, boolean success, String message) {
        return ResponseEntity.status(status).body(
                new ApiResponse<>(status, success, message)
        );
    }

    public static ResponseEntity<ApiResponse<?>> ofService(ServiceResponse<?> service) {
        HttpStatus status = service.success() ? HttpStatus.OK : HttpStatus.BAD_REQUEST;
        return ResponseEntity.status(status).body(
                new ApiResponse<>(status, service.success(), service.response())
        );
    }

    public ApiResponse(HttpStatus status, boolean success, T response) {
        this(status.value(), success, LocalDateTime.now(), response);
    }


    public ResponseEntity<ApiResponse<?>> asResponseEntity(ResponseEntity.BodyBuilder settings) {
        return settings.body(this);
    }

    public record IncludeError(String errorGeneral, String errorClass, String errorMessage) {  }
    public record IncludeFireGenError(String error, int code, String description) { }

}
